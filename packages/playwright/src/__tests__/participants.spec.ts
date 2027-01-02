import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devices } from "@playwright/test";
import { describe, expect, it } from "vitest";

import { act, by, defineRoles, page, participants, text, type ParticipantsOptions, type Roles } from "../ui";
import { patienceOf } from "../ui/participants";
import { chainOf } from "./fake-page";
import { create, fakeBrowser, fakeWorld } from "./fake-browser";

/* eslint-disable @typescript-eslint/no-explicit-any */

type CafeRole = "customer" | "barista";
const OPTIONS: ParticipantsOptions<CafeRole> = { roles: { customer: {}, barista: {} } };

/** A scenario: the fixture made for a world, over a browser. */
function scenario(options: ParticipantsOptions<CafeRole, string> = OPTIONS, browser = fakeBrowser(), roles = defineRoles("customer", "barista")) {
  return scenarioOf(participants(roles, options as ParticipantsOptions<CafeRole>), browser, roles);
}

/** A scenario of a fixture declared once, as a node declares it for all its scenarios. */
function scenarioOf<R extends string>(fixture: ReturnType<typeof participants<R>>, browser = fakeBrowser(), roles?: Roles<R>) {
  const world = fakeWorld(browser);
  const people = create(fixture, world.world);
  return { ...world, people, browser, roles };
}

describe("participants(roles, options)", () => {
  it("is a package fixture of scenario scope, at the top of the world", () => {
    const fixture = participants(defineRoles("customer", "barista"), OPTIONS) as any;
    expect(fixture.kind).toBe("fixture");
    expect(fixture.scope).toBe("scenario");
    expect(fixture.space).toBe("top");
  });

  it.each([
    ["a role left out", { roles: { customer: {} } }, /roles has no barista. Configure every role, even as \{\}/],
    ["a role not declared", { roles: { customer: {}, barista: {}, manager: {} } }, /"manager" is not a role. The roles are customer, barista/],
    ["a device Playwright does not describe", { roles: { customer: { device: "Nokia 3310" }, barista: {} } }, /"Nokia 3310" is not a device Playwright describes/],
    ["credentials as a sign-in", { roles: { customer: { signIn: { email: "j@example.com" } }, barista: {} } }, /signIn is an action, such as act\("sign in", ...\), or the path of a storageState file/],
    ["a persona of no role", { roles: { customer: {}, barista: {} }, personas: { Johnny: "manager" } }, /the persona Johnny: "manager" is not a role/],
    ["a default of no role", { roles: { customer: {}, barista: {} }, default: { name: "a visitor", role: "manager" } }, /the default participant: "manager" is not a role/],
  ])("refuses %s", (_, options, message) => {
    expect(() => participants(defineRoles("customer", "barista"), options as any)).toThrow(message);
  });

  it("checks options a function gives when the scenario starts", () => {
    const fixture = participants(defineRoles("customer", "barista"), () => ({ roles: { customer: {} } }) as any);
    expect(() => create(fixture, fakeWorld(fakeBrowser()).world)).toThrow(/AM3704: .*roles has no barista/);
  });

  it("gives an options function the world, and names it as what the fixture reads", () => {
    const options = ({ env }: { env: { SHOP_URL: string } }) => ({ roles: { customer: { baseURL: env.SHOP_URL }, barista: {} } });
    const fixture = participants(defineRoles("customer", "barista"), options as any) as any;
    expect(fixture.factory[Symbol.for("@autometa/suite-tree/wraps")]).toEqual([options]);
  });
});

describe("the scenario's participants", () => {
  it("binds a persona to a role, and opens their browser when they are first used", async () => {
    const { people, browser } = scenario();
    people.bind("Johnny", "customer");
    expect(people.names).toEqual(["Johnny"]);
    expect(browser.contexts).toHaveLength(1); // Playwright's own
    const johnny = await people.get("Johnny");
    expect(johnny.name).toBe("Johnny");
    expect(johnny.role).toBe("customer");
    expect(browser.contexts).toHaveLength(2);
    expect(johnny.context).toBe(browser.contexts[1]?.context);
    expect(await people.get("Johnny")).toBe(johnny);
  });

  it("gives each participant a context of their own", async () => {
    const { people, browser } = scenario();
    people.bind("Johnny", "customer");
    people.bind("Sara", "barista");
    const [johnny, sara] = await Promise.all([people.get("Johnny"), people.get("Sara")]);
    expect(johnny.context).not.toBe(sara.context);
    expect(browser.contexts).toHaveLength(3);
  });

  it("names the bound participants when a step names one that is not", async () => {
    const { people } = scenario();
    await expect(people.get("Maria")).rejects.toThrow(
      'AM3705: "Maria" is not a participant in this scenario: no names are bound. Bind one with a step such as "Given Maria is a customer".'
    );
    people.bind("Johnny", "customer");
    people.bind("Sara", "barista");
    await expect(people.get("Maria")).rejects.toThrow(/the bound names are Johnny, Sara\./);
  });

  it("knows the configured personas without a binding step, and a step can rebind one before they act", async () => {
    const { people } = scenario({ roles: { customer: {}, barista: {} }, personas: { Johnny: "customer", Sara: "barista" } });
    expect(people.names).toEqual(["Johnny", "Sara"]);
    people.bind("Johnny", "barista");
    expect(people.names).toEqual(["Sara", "Johnny"]);
    expect((await people.get("Johnny")).role).toBe("barista");
  });

  it("refuses to rebind a participant whose browser is open", async () => {
    const { people } = scenario();
    people.bind("Johnny", "customer");
    await people.get("Johnny");
    expect(() => people.bind("Johnny", "barista")).toThrow(/AM3704: .*Johnny is already a customer in this scenario, with a browser open/);
  });

  it("refuses a role or a device the fixture does not know", () => {
    const { people } = scenario();
    expect(() => people.bind("Johnny", "manager" as any)).toThrow(/"manager" is not a role/);
    expect(() => people.bind("Johnny", "customer", { device: "Nokia 3310" as any })).toThrow(/is not a device Playwright describes/);
    expect(() => people.bind("", "customer")).toThrow(/a name is a non-empty text/);
  });

  it("does not keep a binding from one scenario in the next", async () => {
    const browser = fakeBrowser();
    const roles = defineRoles("customer", "barista");
    scenario(OPTIONS, browser, roles).people.bind("Johnny", "customer");
    const next = scenario(OPTIONS, browser, roles).people;
    expect(next.names).toEqual([]);
    await expect(next.get("Johnny")).rejects.toThrow(/AM3705/);
  });

  it("makes a context with the role's device, options and base URL", async () => {
    const { people, browser } = scenario({
      roles: {
        customer: { baseURL: "http://shop.test", context: { locale: "fr-FR" } },
        barista: { baseURL: "http://staff.test", device: "iPad (gen 7) landscape" },
      },
    });
    people.bind("Johnny", "customer");
    people.bind("Sara", "barista");
    people.bind("Ana", "customer", { device: "iPhone 15" });
    await Promise.all(["Johnny", "Sara", "Ana"].map((name) => people.get(name)));
    const [, johnny, sara, ana] = browser.contexts.map((context) => context.options);
    expect(johnny).toEqual({ baseURL: "http://shop.test", locale: "fr-FR" });
    const { defaultBrowserType: _ipad, ...ipad } = devices["iPad (gen 7) landscape"];
    expect(sara).toEqual({ ...ipad, baseURL: "http://staff.test" });
    expect(ana).toMatchObject({ viewport: devices["iPhone 15"].viewport, locale: "fr-FR", baseURL: "http://shop.test" });
    expect(ana).not.toHaveProperty("defaultBrowserType");
  });

  it("closes every participant's context when the scenario ends", async () => {
    const { people, browser, end, cleanups } = scenario();
    people.bind("Johnny", "customer");
    people.bind("Sara", "barista");
    await Promise.all([people.get("Johnny"), people.get("Sara")]);
    expect(cleanups.map(({ label }) => label)).toEqual(["close Johnny's browser context", "close Sara's browser context"]);
    await end();
    expect(browser.contexts.map(({ closed }) => closed)).toEqual([false, true, true]);
  });

  it("gives the participant's current page: the last their context opened that is still open", async () => {
    const { people, browser } = scenario();
    people.bind("Johnny", "customer");
    const johnny = await people.get("Johnny");
    const first = johnny.page;
    const popup = browser.contexts[1]?.open("http://shop.test/orders/A17");
    expect(johnny.page).toBe(popup);
    expect(johnny.page).not.toBe(first);
  });

  it("binds a page among the participant's open pages by its path, and anything else in the current page", async () => {
    const MenuPage = page("menu", "/menu", { count: text(by.testId("basket-count")) });
    const OrderPage = page("order", "/orders/:id", { status: text(by.role("status")) });
    const { people, browser } = scenario();
    people.bind("Johnny", "customer");
    const johnny = await people.get("Johnny");
    const context = browser.contexts[1];
    const menu = context?.open("http://shop.test/menu");
    const order = context?.open("http://shop.test/orders/A17");
    expect(johnny.on(MenuPage).page).toBe(menu);
    expect(johnny.on(OrderPage).page).toBe(order);
    expect(johnny.on(page("checkout", "/checkout", {})).page).toBe(order);
    expect(chainOf(johnny.on(MenuPage.count))).toBe("getByTestId('basket-count')");
  });

  it("keeps how long each role waits, for the expectations that say nothing", async () => {
    const { people } = scenario({ roles: { customer: { patience: "5s" }, barista: {} }, patience: "10s" });
    people.bind("Johnny", "customer");
    people.bind("Sara", "barista");
    expect(patienceOf(await people.get("Johnny"))).toBe("5s");
    expect(patienceOf(await people.get("Sara"))).toBe("10s");
  });

  it("writes a browser record when a participant joins: who, as which role, in which browser or device", async () => {
    const { people, records } = scenario({ roles: { customer: {}, barista: { device: "iPad (gen 7) landscape" } } });
    people.bind("Sara", "barista");
    await people.get("Sara");
    expect(records).toEqual([
      {
        version: 1,
        id: expect.stringMatching(/^browser-/),
        kind: "browser",
        name: "Sara › join as barista",
        startedAt: expect.any(Number),
        durationMs: expect.any(Number),
        status: "passed",
        summary: { participant: "Sara", role: "barista", verb: "join", browser: "chromium", device: "iPad (gen 7) landscape", context: "own" },
      },
    ]);
  });
});

describe("the default participant", () => {
  it("is Playwright's own page and context", () => {
    const { people, world, page: own } = scenario({ roles: { customer: {}, barista: {} }, default: { name: "a visitor", role: "barista" } });
    const visitor = people.default;
    expect(visitor.name).toBe("a visitor");
    expect(visitor.role).toBe("barista");
    expect(visitor.page).toBe(own);
    expect(visitor.context).toBe(world.context);
    expect(people.default).toBe(visitor);
  });

  it("is named default, with the first role, when the options say nothing", () => {
    const { people } = scenario();
    expect(people.default.name).toBe("default");
    expect(people.default.role).toBe("customer");
  });

  it("is what {participant} gives for its name, unless a step binds the name", async () => {
    const { people, browser } = scenario({ roles: { customer: {}, barista: {} }, default: { name: "I", role: "customer" } });
    expect(await people.get("I")).toBe(people.default);
    expect(browser.contexts).toHaveLength(1);
    const next = scenario({ roles: { customer: {}, barista: {} }, default: { name: "I", role: "customer" } });
    next.people.bind("I", "barista");
    const me = await next.people.get("I");
    expect(me).not.toBe(next.people.default);
    expect(me.context).toBe(next.browser.contexts[1]?.context);
  });

  it("writes one record, marked as Playwright's own context", () => {
    const { people, records } = scenario();
    void people.default.page;
    void people.default.page;
    expect(records.map(({ name, summary }) => ({ name, summary }))).toEqual([
      { name: "default › join as customer", summary: { participant: "default", role: "customer", verb: "join", browser: "chromium", context: "playwright" } },
    ]);
  });
});

describe("saved sign-in", () => {
  const signedIn = (options: { role?: string } = {}) => {
    const browser = fakeBrowser((context) => ({ cookies: [{ name: "session", value: String(context.baseURL) }], origins: [], ...options }));
    return browser;
  };

  it("runs the role's action once per worker, in a fresh context, and starts every participant of the role with its state", async () => {
    let runs = 0;
    const signIn = act("sign in", async (me) => {
      runs += 1;
      expect(me.role).toBe("customer");
      expect(me.page).toBeDefined();
    });
    const browser = signedIn();
    const roles = defineRoles("customer", "barista");
    const fixture = participants(roles, { roles: { customer: { baseURL: "http://shop.test", signIn }, barista: {} } });
    const first = scenarioOf(fixture, browser);
    first.people.bind("Johnny", "customer");
    first.people.bind("Ana", "customer");
    await Promise.all([first.people.get("Johnny"), first.people.get("Ana")]);
    const second = scenarioOf(fixture, browser);
    second.people.bind("Johnny", "customer");
    await second.people.get("Johnny");
    expect(runs).toBe(1);
    // Playwright's own, the sign-in context, Johnny and Ana; then the second scenario's own and Johnny.
    const [, signing, johnny, ana, , again] = browser.contexts;
    expect(signing?.closed).toBe(true);
    expect(signing?.options).toEqual({ baseURL: "http://shop.test" });
    const state = { cookies: [{ name: "session", value: "http://shop.test" }], origins: [] };
    for (const context of [johnny, ana, again]) expect(context?.options).toEqual({ baseURL: "http://shop.test", storageState: state });
    expect(first.records.map(({ name, status, summary }) => ({ name, status, summary }))).toEqual([
      { name: "customer › sign in", status: "passed", summary: { role: "customer", verb: "sign in", behaviour: "sign in" } },
      { name: "Johnny › join as customer", status: "passed", summary: expect.objectContaining({ signIn: "action" }) },
      { name: "Ana › join as customer", status: "passed", summary: expect.objectContaining({ signIn: "action" }) },
    ]);
    expect(second.records.map(({ name }) => name)).toEqual(["Johnny › join as customer"]);
  });

  it("signs a role in with its own device, whatever device a participant is bound with", async () => {
    const browser = signedIn();
    const { people } = scenario({ roles: { customer: { signIn: act("sign in", () => undefined) }, barista: {} } }, browser);
    people.bind("Johnny", "customer", { device: "iPhone 15" });
    await people.get("Johnny");
    expect(browser.contexts[1]?.options).toEqual({});
    expect(browser.contexts[2]?.options).toMatchObject({ viewport: devices["iPhone 15"].viewport });
  });

  it("fails the step that needs the role, naming the role and the action, and tries again in the next scenario", async () => {
    let runs = 0;
    const signIn = act("sign in", () => {
      runs += 1;
      if (runs === 1) throw new Error("the Sign in button is missing");
    });
    const browser = signedIn();
    const roles = defineRoles("customer", "barista");
    const fixture = participants(roles, { roles: { customer: { signIn }, barista: {} } });
    const first = scenarioOf(fixture, browser);
    first.people.bind("Johnny", "customer");
    await expect(first.people.get("Johnny")).rejects.toThrow(
      'AM3706: The customer role\'s sign-in, "sign in", failed: the Sign in button is missing'
    );
    expect(browser.contexts[1]?.closed).toBe(true);
    expect(first.records).toEqual([
      expect.objectContaining({ name: "customer › sign in", status: "failed", error: { type: "Error", message: "the Sign in button is missing" } }),
    ]);
    const second = scenarioOf(fixture, browser);
    second.people.bind("Johnny", "customer");
    await second.people.get("Johnny");
    expect(runs).toBe(2);
  });

  it("keeps the sign-ins of two fixtures apart, though their roles, base URL and action names are the same", async () => {
    let who = "nobody";
    const browser = fakeBrowser(() => ({ cookies: [{ name: "session", value: who }], origins: [] }));
    const roles = defineRoles("customer", "barista");
    const signInAs = (name: string) =>
      act("sign in", () => {
        who = name;
      });
    const alice = participants(roles, { roles: { customer: { baseURL: "http://shop.test", signIn: signInAs("alice") }, barista: {} } });
    const bob = participants(roles, { roles: { customer: { baseURL: "http://shop.test", signIn: signInAs("bob") }, barista: {} } });
    const sessionOf = async (fixture: typeof alice): Promise<unknown> => {
      const { people, browser: used } = scenarioOf(fixture, browser);
      people.bind("Johnny", "customer");
      await people.get("Johnny");
      return (used.contexts.at(-1)?.options.storageState as { cookies: { value: string }[] }).cookies[0]?.value;
    };
    expect(await sessionOf(alice)).toBe("alice");
    expect(await sessionOf(bob)).toBe("bob");
    // Each fixture still keeps its own for its later scenarios.
    who = "nobody";
    expect(await sessionOf(alice)).toBe("alice");
    expect(await sessionOf(bob)).toBe("bob");
  });

  it("shows a sign-in file's path with forward slashes, and looks for it as given", async () => {
    const { people } = scenario({ roles: { customer: {}, barista: { signIn: ".auth\\no-such-barista.json" } } });
    people.bind("Sara", "barista");
    await expect(people.get("Sara")).rejects.toThrow('AM3706: The barista role\'s sign-in file ".auth/no-such-barista.json" does not exist');
  });

  it("shows the paths in a failed sign-in's error with forward slashes", async () => {
    const signIn = act("sign in", () => {
      throw new Error("ENOENT: no such file, open 'C:\\cafe\\.auth\\sara.json'");
    });
    const { people, records } = scenario({ roles: { customer: {}, barista: { signIn } } }, fakeBrowser());
    people.bind("Sara", "barista");
    await expect(people.get("Sara")).rejects.toThrow(
      'AM3706: The barista role\'s sign-in, "sign in", failed: ENOENT: no such file, open \'C:/cafe/.auth/sara.json\''
    );
    expect(records[0]?.error?.message).toBe("ENOENT: no such file, open 'C:/cafe/.auth/sara.json'");
  });

  it("takes a storageState file a setup project wrote", async () => {
    const folder = mkdtempSync(join(tmpdir(), "autometa-sign-in-"));
    const file = join(folder, "barista.json");
    writeFileSync(file, JSON.stringify({ cookies: [], origins: [] }));
    const { people, browser, records } = scenario({ roles: { customer: {}, barista: { signIn: file } } });
    people.bind("Sara", "barista");
    await people.get("Sara");
    expect(browser.contexts[1]?.options).toEqual({ storageState: file });
    expect(records[0]?.summary).toMatchObject({ signIn: "file" });
  });

  it("names the role and the file when the storageState file is missing", async () => {
    const { people } = scenario({ roles: { customer: {}, barista: { signIn: ".auth/no-such-barista.json" } } });
    people.bind("Sara", "barista");
    await expect(people.get("Sara")).rejects.toThrow(/AM3706: The barista role's sign-in file ".auth\/no-such-barista.json" does not exist/);
  });
});
