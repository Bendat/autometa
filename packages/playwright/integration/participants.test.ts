import { existsSync, mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, devices, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { defineSuite } from "@autometa/suite-tree";

import { act, button, by, defineRoles, input, locatorMatchers, page, participants, text, type Participants, type ParticipantsOptions, type Roles } from "../src/ui";
import { runStep } from "../src/__tests__/tree-step";

// Participants in a real browser: each a context of their own, made from the browser of Playwright's own context, on a
// café served locally. A cookie says who is signed in.

const cookieOf = (header: string | undefined, name: string): string | undefined =>
  header
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([key]) => key === name)?.[1];

const SIGN_IN = `<!doctype html><title>Sign in</title>
<form action="/login" aria-label="Sign in">
  <label>Email <input name="email"></label>
  <button>Sign in</button>
</form>`;

const MENU = (who: string | undefined, agent: string | undefined) => `<!doctype html><title>Menu</title>
<p role="status">${who === undefined ? "signed out" : `signed in as ${decodeURIComponent(who)}`}</p>
<p data-testid="agent">${agent ?? ""}</p>`;

const SignInPage = page("sign-in", "/sign-in", {
  email: input(by.label("Email")),
  submit: button(by.role("button", { name: "Sign in" })),
});
const MenuPage = page("menu", "/menu", { status: text(by.role("status")), agent: text(by.testId("agent")) });

const signInAs = (email: string) =>
  act("sign in", async (me) => {
    await me.page.goto(SignInPage.path);
    const form = me.on(SignInPage);
    await form.email.fill(email);
    await form.submit.click();
    await me.page.waitForURL(/\/menu$/);
  });

type CafeRole = "customer" | "barista";

// CI installs the browser, so there a missing one is a failure. Elsewhere the tests are skipped.
// eslint-disable-next-line turbo/no-undeclared-env-vars -- every CI sets it
const hasBrowser = Boolean(process.env["CI"]) || existsSync(chromium.executablePath());

describe.skipIf(!hasBrowser)("participants in a browser", () => {
  let server: Server;
  let origin: string;
  let browser: Browser;
  const logins: string[] = [];
  const ends: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://localhost");
      response.setHeader("content-type", "text/html");
      if (url.pathname === "/login") {
        const email = url.searchParams.get("email") ?? "";
        logins.push(email);
        response.writeHead(302, { "set-cookie": `session=${encodeURIComponent(email)}; Path=/`, location: "/menu" });
        response.end();
        return;
      }
      response.end(url.pathname === "/sign-in" ? SIGN_IN : MENU(cookieOf(request.headers.cookie, "session"), request.headers["user-agent"]));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch();
  });

  afterEach(async () => {
    for (const end of ends.splice(0)) await end();
  });

  afterAll(async () => {
    await browser?.close();
    server?.close();
  });

  type Declared = ReturnType<typeof participants<CafeRole>>;

  /** A scenario's world, with Playwright's own context and page, as the fixture reads it. */
  async function scenario(roles: Roles<CafeRole>, options: ParticipantsOptions<CafeRole, string>) {
    return scenarioOf(participants(roles, options as ParticipantsOptions<CafeRole>));
  }

  /** A scenario of a fixture declared once, as a node declares it for all its scenarios. */
  async function scenarioOf(declared: Declared) {
    const own: BrowserContext = await browser.newContext({ baseURL: origin });
    const ownPage: Page = await own.newPage();
    const cleanups: (() => unknown)[] = [];
    const records: Record<string, unknown>[] = [];
    const world = {
      context: own,
      page: ownPage,
      cleanup: { add: (_label: string, fn: () => unknown) => void cleanups.push(fn) },
      attach: (_name: string, data: string, attach: { mediaType?: string } = {}) => {
        if (attach.mediaType === "application/vnd.autometa.activity+json") records.push(JSON.parse(data));
      },
    };
    const fixture = declared as unknown as { factory: (world: object) => Participants<CafeRole> };
    const people = fixture.factory(world);
    let ended = false;
    const end = async () => {
      if (ended) return;
      ended = true;
      for (const fn of cleanups.splice(0).reverse()) await fn();
      await own.close();
    };
    ends.push(end);
    return { people, records, own, ownPage, end };
  }

  it("gives two participants of one scenario a context each, with their own cookies", async () => {
    const { people } = await scenario(defineRoles("customer", "barista"), {
      roles: {
        customer: { baseURL: origin, signIn: signInAs("johnny@cafe.test") },
        barista: { baseURL: origin, signIn: signInAs("sara@cafe.test") },
      },
    });
    people.bind("Johnny", "customer");
    people.bind("Sara", "barista");
    const [johnny, sara] = await Promise.all([people.get("Johnny"), people.get("Sara")]);
    expect(johnny.context).not.toBe(sara.context);
    await johnny.page.goto(MenuPage.path);
    await sara.page.goto(MenuPage.path);
    expect(await johnny.on(MenuPage).status.text()).toBe("signed in as johnny@cafe.test");
    expect(await sara.on(MenuPage).status.text()).toBe("signed in as sara@cafe.test");
    expect((await johnny.context.cookies()).map(({ value }) => decodeURIComponent(value))).toEqual(["johnny@cafe.test"]);
    expect((await sara.context.cookies()).map(({ value }) => decodeURIComponent(value))).toEqual(["sara@cafe.test"]);
  });

  it("signs a role in once per worker, and starts every later participant of the role signed in", async () => {
    logins.length = 0;
    const roles = defineRoles("customer", "barista");
    const declared = participants(roles, {
      roles: { customer: { baseURL: origin, signIn: signInAs("johnny@cafe.test") }, barista: { baseURL: origin } },
    });
    const first = await scenarioOf(declared);
    first.people.bind("Johnny", "customer");
    first.people.bind("Ana", "customer");
    await Promise.all([first.people.get("Johnny"), first.people.get("Ana")]);
    await first.end();
    const second = await scenarioOf(declared);
    second.people.bind("Johnny", "customer");
    const johnny = await second.people.get("Johnny");
    await johnny.page.goto(MenuPage.path);
    expect(await johnny.on(MenuPage).status.text()).toBe("signed in as johnny@cafe.test");
    expect(logins).toEqual(["johnny@cafe.test"]);
    // A role with no sign-in starts signed out.
    second.people.bind("Sara", "barista");
    const sara = await second.people.get("Sara");
    await sara.page.goto(MenuPage.path);
    expect(await sara.on(MenuPage).status.text()).toBe("signed out");
  });

  it("takes a storageState file for a role's sign-in", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "autometa-participants-")), "barista.json");
    const setup = await browser.newContext();
    await setup.addCookies([{ name: "session", value: "sara%40cafe.test", url: origin }]);
    await setup.storageState({ path: file });
    await setup.close();
    const { people, records } = await scenario(defineRoles("customer", "barista"), {
      roles: { customer: {}, barista: { baseURL: origin, signIn: file } },
    });
    people.bind("Sara", "barista");
    const sara = await people.get("Sara");
    await sara.page.goto(MenuPage.path);
    expect(await sara.on(MenuPage).status.text()).toBe("signed in as sara@cafe.test");
    expect(records[0]).toMatchObject({ summary: { signIn: "file" } });
  });

  it("opens a participant on a device by name", async () => {
    const { people } = await scenario(defineRoles("customer", "barista"), {
      roles: { customer: { baseURL: origin }, barista: { baseURL: origin, device: "iPad (gen 7) landscape" } },
    });
    people.bind("Sara", "barista");
    people.bind("Johnny", "customer", { device: "iPhone 15" });
    const [sara, johnny] = await Promise.all([people.get("Sara"), people.get("Johnny")]);
    expect(sara.page.viewportSize()).toEqual(devices["iPad (gen 7) landscape"].viewport);
    expect(johnny.page.viewportSize()).toEqual(devices["iPhone 15"].viewport);
    await sara.page.goto(MenuPage.path);
    expect(await sara.on(MenuPage).agent.text()).toBe(devices["iPad (gen 7) landscape"].userAgent);
    expect(await johnny.page.evaluate(() => navigator.maxTouchPoints > 0)).toBe(true);
  });

  it("gives Playwright's own page to the default participant", async () => {
    const { people, ownPage, own } = await scenario(defineRoles("customer", "barista"), {
      roles: { customer: {}, barista: {} },
      default: { name: "a visitor", role: "customer" },
    });
    const visitor = people.default;
    expect(visitor.page).toBe(ownPage);
    expect(visitor.context).toBe(own);
    await visitor.page.goto(MenuPage.path);
    expect(await visitor.on(MenuPage).status.text()).toBe("signed out");
  });

  it("binds I as a persona like any other", async () => {
    const { people } = await scenario(defineRoles("customer", "barista"), {
      roles: { customer: { baseURL: origin, signIn: signInAs("me@cafe.test") }, barista: {} },
    });
    people.bind("I", "customer");
    const me = await people.get("I");
    expect(me.name).toBe("I");
    await me.page.goto(MenuPage.path);
    expect(await me.on(MenuPage).status.text()).toBe("signed in as me@cafe.test");
  });

  it("closes each participant's context when the scenario ends", async () => {
    const { people, end } = await scenario(defineRoles("customer", "barista"), {
      roles: { customer: { baseURL: origin }, barista: { baseURL: origin } },
    });
    people.bind("Johnny", "customer");
    const johnny = await people.get("Johnny");
    const closed = new Promise<void>((resolve) => johnny.context.on("close", () => resolve()));
    await end();
    await closed;
    expect(johnny.context.pages()).toEqual([]);
  });

  it("writes a browser record for each sign-in and each participant who joins", async () => {
    const { people, records } = await scenario(defineRoles("customer", "barista"), {
      roles: {
        customer: { baseURL: origin, signIn: signInAs("johnny@cafe.test") },
        barista: { baseURL: origin, device: "iPad (gen 7) landscape" },
      },
    });
    people.bind("Johnny", "customer");
    people.bind("Sara", "barista");
    await people.get("Johnny");
    await people.get("Sara");
    expect(records.map(({ kind, name, status, summary }) => ({ kind, name, status, summary }))).toEqual([
      { kind: "browser", name: "customer › sign in", status: "passed", summary: { role: "customer", verb: "sign in", behaviour: "sign in" } },
      {
        kind: "browser",
        name: "Johnny › join as customer",
        status: "passed",
        summary: { participant: "Johnny", role: "customer", verb: "join", browser: "chromium", signIn: "action", context: "own" },
      },
      {
        kind: "browser",
        name: "Sara › join as barista",
        status: "passed",
        summary: { participant: "Sara", role: "barista", verb: "join", browser: "chromium", device: "iPad (gen 7) landscape", context: "own" },
      },
    ]);
  });

  it("waits for what a participant expects to see as long as their role's patience", async () => {
    const { people } = await scenario(defineRoles("customer", "barista"), {
      roles: { customer: { baseURL: origin, patience: 700 }, barista: {} },
    });
    people.bind("Johnny", "customer");
    const johnny = await people.get("Johnny");
    await johnny.page.goto(MenuPage.path);
    const suite = defineSuite({ assertions: { matchers: { ...locatorMatchers } } });
    for (const subject of [johnny.on(MenuPage).status, johnny.page]) {
      const { error } = await runStep(suite, async ({ ensure }) => {
        const see = ensure as unknown as (subject: unknown) => Record<"toHaveText" | "toHaveTitle", (expected: string) => PromiseLike<void>>;
        await ("path" in subject ? see(subject).toHaveText("Ready") : see(subject).toHaveTitle("Ready"));
      });
      expect(error?.message).toMatch(/700ms/);
    }
  });
});
