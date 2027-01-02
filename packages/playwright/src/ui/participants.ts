// UI-B: the participants of a scenario. A participant is a named user with a role and a browser context of their own,
// made from the browser of Playwright's `context` with the role's device, options and saved sign-in. The unbound
// default participant is Playwright's own page.
import { existsSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import { devices, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from "@playwright/test";

import type { Duration } from "@autometa/assertions";
import { toPosix } from "@autometa/project/pure";
import { packageFixture, type BringingFixtureDef, type Brings, type FactoryWorld, type Spec } from "@autometa/suite-tree";

import { readAction, type Action } from "./action";
import { on as bindIn, type Bound } from "./bound";
import { readDecl, type AnyDecl } from "./declarations";
import { locatorMatchers, type LocatorMatchers } from "./matchers";
import { PATIENCE, patienceOf, takeContext } from "./patience";
import { AM3704, AM3705, AM3706, AM3707, UIError } from "./errors";
import { redact, runningTest, videoSetting } from "./host";
import type { Roles } from "./roles";
import { joinRecord, type RecordWriter } from "./records";
import { savedSignIn, signInFixture, type SavedState, type SignInFixture } from "./sign-in";

// ------------------------------------------------------------------------------------------------ the types

/** The literal keys of a type that also has an index signature. */
type KnownKeys<T> = keyof { [K in keyof T as string extends K ? never : number extends K ? never : K]: T[K] };

/**
 * A device Playwright describes (`devices["iPhone 15"]`), by name. `devices` has an index signature, so `keyof` alone
 * would be `string`: only the named ones are offered, and a custom device goes in a role's `context`.
 */
export type DeviceName = KnownKeys<typeof devices>;

/** What a role is: how its users sign in and what browser context they get. */
export interface RoleOptions {
  /**
   * Saved sign-in: an action that signs in, run the first time a worker needs the role, in a fresh context whose state
   * (`storageState`) every participant of the role in that worker then starts with; or the path of a `storageState` file
   * a Playwright setup project wrote. Without it, the role's users start signed out.
   */
  readonly signIn?: Action | string;
  /** The base URL the role's pages resolve against. Default: the Playwright project's. */
  readonly baseURL?: string;
  /** A device Playwright describes, by name: "Johnny on a phone, Sara on a tablet" is one scenario. */
  readonly device?: DeviceName;
  /** How long this role's users wait for what they expect to see, when the expectation says nothing. */
  readonly patience?: Duration;
  /** Any other option of Playwright's `browser.newContext`. */
  readonly context?: Omit<BrowserContextOptions, "baseURL" | "storageState">;
}

export interface ParticipantsOptions<R extends string, Pn extends string = never> {
  /** Every role, with how its users sign in and what browser context they get. A role left out is a compile error. */
  readonly roles: { readonly [K in R]: RoleOptions };
  /** Personas known without a binding step: `{ Johnny: "customer" }`. */
  readonly personas?: { readonly [K in Pn]: NoInfer<R> };
  /**
   * Who acts where no participant is named: a name for the report and a role. It is Playwright's own `page` and
   * `context`, so the project's `use` options apply to it, not the role's. Default: `{ name: "default" }` with the first
   * role.
   */
  readonly default?: { readonly name: string; readonly role: NoInfer<R> };
  /** How long participants wait for what they expect to see, when neither the expectation nor the role says. */
  readonly patience?: Duration;
}

/** The scenario's participants: the `participants` fixture, at the top of the world (`({ participants }) => ...`). */
export interface Participants<R extends string> {
  /** Binds a persona to a role, for this scenario only. Their browser context is made when they are first used. */
  bind(name: string, role: R, options?: { readonly device?: DeviceName }): void;
  /** The participant of that name, their browser open. Unbound, it fails with the names that are bound. */
  get(name: string): Promise<Participant<R>>;
  /** Who acts in steps with no participant: Playwright's own page. */
  readonly default: Participant<R>;
  /** The names known in this scenario: the configured personas, then the bound names, in binding order. */
  readonly names: readonly string[];
}

/** A named user in a scenario, with a browser context of their own. */
export interface Participant<R extends string = string> {
  readonly name: string;
  readonly role: R;
  /** Their current page: the last one their context opened that is still open. */
  readonly page: Page;
  readonly context: BrowserContext;
  /**
   * A declaration resolved in this participant's browser. A page resolves in the last of their open pages whose address
   * matches its path, so a popup needs no switching, and in their current page when none does.
   */
  on<D extends AnyDecl>(declaration: D): Bound<D>;
}

// ------------------------------------------------------------------------------------------------ internal seams

const PARTICIPANTS = Symbol.for("@autometa/playwright/participants");

/** Whether a value is the participants fixture's value (of any copy of this package). */
export const isParticipants = (value: unknown): value is Participants<string> =>
  typeof value === "object" && value !== null && (value as { readonly [PARTICIPANTS]?: true })[PARTICIPANTS] === true;

export { patienceOf };

// ------------------------------------------------------------------------------------------------ the fixture

/** The members of the scenario's world the fixture reads. `context` and `page` are Playwright's. */
interface FixtureWorld {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly cleanup: { add(label: string, fn: () => unknown): void };
  readonly attach: (name: string, data: unknown, options?: { readonly mediaType?: string }) => void;
}

interface Binding<R extends string> {
  readonly role: R;
  readonly device?: DeviceName | undefined;
}

const DEFAULT_NAME = "default";

const knownDevice = (name: unknown): name is DeviceName =>
  typeof name === "string" && Object.prototype.hasOwnProperty.call(devices, name);

const deviceOptions = (name: DeviceName | undefined): BrowserContextOptions => {
  if (name === undefined) {
    return {};
  }
  // `defaultBrowserType` says which browser the device is; the browser is the project's.
  const { defaultBrowserType: _browser, ...descriptor } = devices[name];
  return descriptor;
};

/** Where an address's path ends with a page's path, `:name` segments matching any segment. */
const pathMatcher = (path: string): RegExp => {
  const pattern = path
    .split("/")
    .map((segment) => (segment.startsWith(":") ? "[^/]+" : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    .join("/");
  return new RegExp(`${pattern.startsWith("/") ? "" : "/"}${pattern}/?$`);
};

const pathOf = (page: Page): string | undefined => {
  try {
    return new URL(page.url()).pathname;
  } catch {
    return undefined;
  }
};

/** A participant over a context and its pages. */
function participantOf<R extends string>(
  name: string,
  role: R,
  context: () => BrowserContext,
  firstPage: () => Page,
  patience: Duration | undefined
): Participant<R> {
  const current = (): Page => context().pages().at(-1) ?? firstPage();
  const participant = {
    name,
    role,
    get page(): Page {
      return current();
    },
    get context(): BrowserContext {
      return context();
    },
    on<D extends AnyDecl>(declaration: D): Bound<D> {
      const data = readDecl(declaration);
      if (data?.kind === "page" && data.template.page !== undefined) {
        const matcher = pathMatcher(data.template.page.url);
        const found = context()
          .pages()
          .filter((page) => matcher.test(pathOf(page) ?? ""))
          .at(-1);
        return bindIn(found ?? current(), declaration);
      }
      return bindIn(current(), declaration);
    },
  };
  Object.defineProperty(participant, PATIENCE, { value: patience });
  const made = Object.freeze(participant) as Participant<R>;
  takeContext(context(), made);
  return made;
}

function checkRole(roles: Roles<string>, role: unknown, where: string): void {
  if (typeof role !== "string" || !roles.names.includes(role)) {
    throw new UIError(AM3704, `${where}: ${JSON.stringify(role)} is not a role. The roles are ${roles.names.join(", ")}.`);
  }
}

function checkDevice(device: unknown, where: string): void {
  if (device !== undefined && !knownDevice(device)) {
    throw new UIError(
      AM3704,
      `${where}: ${JSON.stringify(device)} is not a device Playwright describes. Name one of Playwright's devices, or give a custom one in the role's context options.`
    );
  }
}

function checkOptions<R extends string>(roles: Roles<R>, options: ParticipantsOptions<R, string>): void {
  if (typeof options !== "object" || options === null || typeof options.roles !== "object" || options.roles === null) {
    throw new UIError(AM3704, "participants(roles, options) needs { roles }: how each role signs in and what context it gets.");
  }
  const missing = roles.names.filter((role) => !(role in options.roles));
  if (missing.length > 0) {
    throw new UIError(AM3704, `participants(roles, options): roles has no ${missing.join(", ")}. Configure every role, even as {}.`);
  }
  for (const [role, settings] of Object.entries<RoleOptions>(options.roles)) {
    checkRole(roles, role, "participants(roles, options).roles");
    checkDevice(settings.device, `the ${role} role`);
    const signIn = settings.signIn;
    if (signIn !== undefined && typeof signIn !== "string" && readAction(signIn) === undefined) {
      throw new UIError(AM3704, `the ${role} role: signIn is an action, such as act("sign in", ...), or the path of a storageState file.`);
    }
  }
  for (const [persona, role] of Object.entries<string>(options.personas ?? {})) {
    checkRole(roles, role, `the persona ${persona}`);
  }
  if (options.default !== undefined) {
    checkRole(roles, options.default.role, "the default participant");
  }
}

class ScenarioParticipants<R extends string> implements Participants<R> {
  readonly [PARTICIPANTS] = true as const;
  private readonly bindings = new Map<string, Binding<R>>();
  private readonly opened = new Map<string, Promise<Participant<R>>>();
  private defaultParticipant: Participant<R> | undefined;

  constructor(
    private readonly roles: Roles<R>,
    private readonly options: ParticipantsOptions<R, string>,
    private readonly world: FixtureWorld,
    private readonly records: RecordWriter,
    /** The fixture's own identity, which its saved sign-ins are kept and written under. */
    private readonly signIns: SignInFixture
  ) {
    for (const [persona, role] of Object.entries<R>((options.personas ?? {}) as Record<string, R>)) {
      this.bindings.set(persona, { role });
    }
  }

  get names(): readonly string[] {
    return Object.freeze([...this.bindings.keys()]);
  }

  bind(name: string, role: R, options: { readonly device?: DeviceName } = {}): void {
    if (typeof name !== "string" || name.trim() === "") {
      throw new UIError(AM3704, `participants.bind(name, role): a name is a non-empty text, not ${JSON.stringify(name)}.`);
    }
    checkRole(this.roles, role, `participants.bind("${name}", role)`);
    checkDevice(options.device, `participants.bind("${name}", "${role}")`);
    if (this.opened.has(name)) {
      throw new UIError(
        AM3704,
        `participants.bind("${name}", "${role}"): ${name} is already a ${this.bindings.get(name)?.role ?? role} in this scenario, with a browser open.`
      );
    }
    // Bound again before they act, a name takes the later role: a step can rebind a configured persona.
    this.bindings.delete(name);
    this.bindings.set(name, { role, device: options.device });
  }

  get(name: string): Promise<Participant<R>> {
    const known = this.opened.get(name);
    if (known !== undefined) {
      return known;
    }
    const binding = this.bindings.get(name);
    if (binding === undefined) {
      if (name === this.defaultName) {
        return Promise.resolve(this.default);
      }
      return Promise.reject(this.unbound(name));
    }
    const opening = this.open(name, binding);
    this.opened.set(name, opening);
    return opening;
  }

  get default(): Participant<R> {
    if (this.defaultParticipant === undefined) {
      const role = this.options.default?.role ?? (this.roles.names[0] as R);
      const world = this.world;
      this.defaultParticipant = participantOf(this.defaultName, role, () => world.context, () => world.page, this.patienceFor(role));
      this.records.write(joinRecord({ name: this.defaultName, role, browser: browserName(world.context), own: true }));
    }
    return this.defaultParticipant;
  }

  private get defaultName(): string {
    return this.options.default?.name ?? DEFAULT_NAME;
  }

  private patienceFor(role: R): Duration | undefined {
    return this.options.roles[role].patience ?? this.options.patience;
  }

  private unbound(name: string): UIError {
    const names = this.names;
    const bound = names.length === 0 ? "no names are bound" : `the bound names are ${names.join(", ")}`;
    return new UIError(
      AM3705,
      `"${name}" is not a participant in this scenario: ${bound}. Bind one with a step such as "Given ${name} is a ${this.roles.names[0]}".`
    );
  }

  private async open(name: string, binding: Binding<R>): Promise<Participant<R>> {
    const startedAt = Date.now();
    const { role } = binding;
    const settings = this.options.roles[role];
    const device = binding.device ?? settings.device;
    const browser = browserOf(this.world.context, name);
    const base = contextOptions(settings, device);
    const signedIn = await this.signInState(role, settings, browser);
    const video = videoSetting(runningTest());
    const context = await browser.newContext({
      ...base,
      ...(signedIn !== undefined ? { storageState: signedIn } : {}),
      ...(video !== undefined ? { recordVideo: video } : {}),
    });
    // Every page they open, so the video of one closed before the end is kept too.
    const pages: Page[] = [];
    context.on("page", (opened) => pages.push(opened));
    this.world.cleanup.add(`close ${name}'s browser context`, () => closeContext(name, context, video !== undefined ? pages : []));
    const page = await context.newPage();
    this.records.write(
      joinRecord({
        name,
        role,
        browser: browserName(this.world.context),
        device,
        signIn: settings.signIn === undefined ? undefined : typeof settings.signIn === "string" ? "file" : "action",
        startedAt,
      })
    );
    return participantOf(name, role, () => context, () => page, this.patienceFor(role));
  }

  private async signInState(role: R, settings: RoleOptions, browser: Browser): Promise<SavedState | string | undefined> {
    const { signIn } = settings;
    if (signIn === undefined) {
      return undefined;
    }
    if (typeof signIn === "string") {
      if (!existsSync(resolvePath(signIn))) {
        throw new UIError(
          AM3706,
          `The ${role} role's sign-in file "${toPosix(signIn)}" does not exist. Write it with a Playwright setup project, or give the role a sign-in action.`
        );
      }
      return signIn;
    }
    const action = readAction(signIn);
    if (action === undefined) {
      return undefined;
    }
    return savedSignIn({
      fixture: this.signIns,
      role,
      action,
      browser,
      // The role's own options: a participant bound with another device shares the role's sign-in.
      options: contextOptions(settings, settings.device),
      baseURL: settings.baseURL,
      device: settings.device,
      records: this.records,
      participant: (context, page) => participantOf(role, role, () => context, () => page, this.patienceFor(role)),
    });
  }
}

function contextOptions(settings: RoleOptions, device: DeviceName | undefined): BrowserContextOptions {
  return {
    ...deviceOptions(device),
    ...settings.context,
    ...(settings.baseURL !== undefined ? { baseURL: settings.baseURL } : {}),
  };
}

function browserOf(context: BrowserContext, name: string): Browser {
  const browser = context.browser();
  if (browser === null) {
    throw new UIError(
      AM3707,
      `${name}'s browser context cannot be made: Playwright's context has no browser to make another in (a persistent context, or Android).`
    );
  }
  return browser;
}

const browserName = (context: BrowserContext): string | undefined => {
  try {
    return context.browser()?.browserType().name();
  } catch {
    return undefined;
  }
};

/** Closes a participant's context, and attaches the video of each page they opened (with video) to the test. */
async function closeContext(name: string, context: BrowserContext, pages: readonly Page[]): Promise<void> {
  await context.close();
  const info = runningTest();
  const videos = pages.flatMap((page) => {
    const video = page.video();
    return video === null ? [] : [video];
  });
  if (info === undefined || videos.length === 0) {
    return;
  }
  let index = 0;
  for (const video of videos) {
    const path = await video.path().catch(() => undefined);
    if (path !== undefined) {
      const label = redact(`video: ${name}${index === 0 ? "" : ` (${index + 1})`}`);
      await info.attach(label, { path, contentType: "video/webm" });
      index += 1;
    }
  }
}

/**
 * The participants of a node's scenarios, as a package fixture: it puts `participants` at the top of the world, one
 * per scenario, and every browser context it opens is closed when the scenario ends. The options may be a function of
 * the world, for values from `env`. Declare it under the name `participants`, which `{participant}` reads, on a node
 * that declares `playwright: ["context"]` or `["page"]`: the participants' contexts are made from the browser of
 * Playwright's `context`, and the default participant is Playwright's own `page`.
 *
 * @example
 * fixtures() {
 *   return {
 *     participants: participants(cafeRoles, ({ env }) => ({
 *       roles: {
 *         customer: { baseURL: env.SHOP_URL, signIn: signInAs(env.CUSTOMER_EMAIL, env.CUSTOMER_PASSWORD) },
 *         barista: { baseURL: env.STAFF_URL, signIn: ".auth/barista.json", device: "iPad (gen 7) landscape" },
 *       },
 *     })),
 *   };
 * }
 */
export function participants<const R extends string, const Pn extends string = never, Sp extends Spec = Spec>(
  roles: Roles<R>,
  options:
    | ParticipantsOptions<NoInfer<R>, Pn>
    | ((world: FactoryWorld<Sp, "scenario">) => ParticipantsOptions<NoInfer<R>, Pn>)
): BringingFixtureDef<Participants<R>, "scenario", Sp, Brings<LocatorMatchers, Record<never, never>>> {
  if (typeof roles !== "object" || roles === null || !Array.isArray(roles.names)) {
    throw new UIError(AM3704, "participants(roles, options) needs the roles defineRoles(...) made.");
  }
  if (typeof options !== "function") {
    checkOptions(roles, options as ParticipantsOptions<R, string>);
  }
  // Each declared fixture keeps its own saved sign-ins, across its scenarios: another fixture's may be other people.
  const signIns = signInFixture();
  const factory = (world: FactoryWorld<Sp, "scenario">): Participants<R> => {
    const resolved = (typeof options === "function" ? options(world) : options) as ParticipantsOptions<R, string>;
    if (typeof options === "function") {
      checkOptions(roles, resolved);
    }
    const fixtureWorld = world as unknown as FixtureWorld;
    return new ScenarioParticipants(roles, resolved, fixtureWorld, recordsFor(fixtureWorld), signIns);
  };
  // The suite tree finds the fixtures a factory reads by the names in its text: the options function is where they are named.
  if (typeof options === "function") {
    Object.defineProperty(factory, Symbol.for("@autometa/suite-tree/wraps"), { value: [options] });
  }
  // The locator matchers arrive with the fixture, on the `ensure` of the node that declares it and of those below.
  return packageFixture(factory as (world: unknown) => Participants<R>, {
    assertions: { from: "@autometa/playwright", matchers: { ...locatorMatchers } },
  }) as unknown as BringingFixtureDef<Participants<R>, "scenario", Sp, Brings<LocatorMatchers, Record<never, never>>>;
}

const ACTIVITY_MEDIA_TYPE = "application/vnd.autometa.activity+json";

/** Writes activity records to the step that is running, through the world's `attach`, which masks every secret. */
const recordsFor = (world: FixtureWorld): RecordWriter => ({
  write: (record) => {
    world.attach(record.name, JSON.stringify(record), { mediaType: ACTIVITY_MEDIA_TYPE });
  },
});

export { ACTIVITY_MEDIA_TYPE };
