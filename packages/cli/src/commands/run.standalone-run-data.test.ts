/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the processes it starts */
/* eslint-disable @typescript-eslint/no-explicit-any -- envelopes of the Messages stream are read as JSON */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-standalone-run-data");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_WORKERS",
  "RUN_TRACE",
  "RUN_STARTED_AT",
  "RUN_BEFORE_FAILS",
  "CAFE_PASSWORD",
];

/**
 * The run in the main process (D-147 items 3 and 4, D-155): with workers, `BeforeRun`, `AfterRun` and the run's fixtures
 * live in the command's own process, and a worker reads a fixture's value from it. Driven in this process, so it forks the
 * built worker entry (`dist/worker.cjs`): build `@autometa/cli` first.
 */
describe("the run with workers: run fixtures and run hooks", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;
  let printed: string[] = [];
  let warned: string[] = [];

  beforeAll(() => {
    expect(existsSync(join(packageDir, "dist", "worker.cjs")), "build @autometa/cli first: dist/worker.cjs is the worker entry").toBe(true);
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });

  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    for (const key of [...environmentKeys, "AUTOMETA_CACHE_DIR"]) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    dir = join(workRoot, `project-${++counter}`);
    mkdirSync(dir, { recursive: true });
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    process.env.RUN_TRACE = join(dir, "trace.txt");
    printed = [];
    warned = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      printed.push(stripVTControlCharacters(args.map(String).join(" ")));
    });
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warned.push(stripVTControlCharacters(args.map(String).join(" ")));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  const PREAMBLE = `import { appendFileSync } from "node:fs";
import { defineEnv, defineSuite, e } from "@autometa/autometa";

const note = (line: string): void => appendFileSync(process.env.RUN_TRACE as string, line + "\\n");
`;

  const scaffold = (suite: string, features: Record<string, string>, extra: Record<string, string> = {}): void => {
    const all: Record<string, string> = {
      "package.json": `{ "name": "run-data-project", "private": true, "type": "module" }\n`,
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({ default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } } });
`,
      "src/suite.ts": PREAMBLE + suite,
      ...features,
      ...extra,
    };
    for (const [rel, content] of Object.entries(all)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const feature = (name: string, scenarios: readonly (readonly [string, ...string[]])[], tags = ""): string =>
    `${tags ? `${tags}\n` : ""}Feature: ${name}\n\n${scenarios
      .map(([title, ...steps]) => `  Scenario: ${title}\n${steps.map((step) => `    Given ${step}\n`).join("")}`)
      .join("\n")}`;

  const three = (step: string): Record<string, string> =>
    Object.fromEntries(["a", "b", "c"].map((name) => [`src/features/${name}.feature`, feature(name.toUpperCase(), [[`${name} reads`, step]])]));

  const output = (): string => printed.join("\n");

  const trace = (): string[] => (existsSync(join(dir, "trace.txt")) ? readFileSync(join(dir, "trace.txt"), "utf8").split("\n").filter(Boolean) : []);

  const run = (workers: number, options: Record<string, unknown> = {}) => runFeatures({ cwd: dir, mode: "standalone", workers, ...options });

  const MENU = `export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      menu: fixture(async ({ cleanup }) => {
        note("menu:" + process.pid);
        cleanup.add("close the menu", () => note("menu-down:" + process.pid));
        await new Promise((resolve) => setTimeout(resolve, 100));
        return { builtBy: process.pid, at: new Date(0), ticket: 10n ** 20n, bytes: new Uint8Array([1, 2, 3]), drinks: ["mocha"], none: undefined };
      }, { scope: "run" }),
      till: fixture(({ cleanup }) => {
        cleanup.add("close the till", () => note("till-down:" + process.pid));
        return { pid: process.pid };
      }, { scope: "worker" }),
    };
  },
});
root.BeforeRun({ name: "open the run" }, () => note("before-run:" + process.pid));
root.AfterRun(({ app }) => note("after-run:" + process.pid + ":" + app.menu.drinks[0]));
root.Given("the menu is read", ({ app }) => {
  const { builtBy, at, ticket, bytes, drinks } = app.menu;
  const whole = at instanceof Date && at.getTime() === 0 && ticket === 10n ** 20n && bytes instanceof Uint8Array && bytes.join() === "1,2,3";
  note("read:" + process.pid + ":" + builtBy + ":" + whole + ":" + Object.isFrozen(app.menu) + ":" + Object.isFrozen(drinks) + ":" + app.till.pid);
});
root.Given("the menu is written to", ({ app }) => {
  (app.menu.drinks as string[]).push("tea");
});
`;

  it("builds a run fixture once, in the command's process, and every worker reads it whole and frozen", async () => {
    scaffold(MENU, three("the menu is read"));
    const summary = await run(3);
    expect(output()).not.toContain("AM25");
    expect([summary.total, summary.passed]).toEqual([3, 3]);
    const lines = trace();
    expect(lines.filter((line) => line.startsWith("menu:"))).toEqual([`menu:${process.pid}`]);
    const reads = lines.filter((line) => line.startsWith("read:")).map((line) => line.split(":"));
    expect(reads).toHaveLength(3);
    for (const [, reader, builtBy, whole, frozen, frozenInside] of reads) {
      expect(reader).not.toBe(String(process.pid));
      expect([builtBy, whole, frozen, frozenInside]).toEqual([String(process.pid), "true", "true", "true"]);
    }
  }, 120_000);

  it("runs BeforeRun before any worker and AfterRun after the last worker ended, in the command's process, with the value", async () => {
    scaffold(MENU, three("the menu is read"));
    await run(3);
    const lines = trace();
    expect(lines[0]).toBe(`before-run:${process.pid}`);
    expect(lines.filter((line) => line.startsWith("before-run:"))).toHaveLength(1);
    expect(lines.slice(-2)).toEqual([`after-run:${process.pid}:mocha`, `menu-down:${process.pid}`]);
    expect(lines.filter((line) => line.startsWith("till-down:")).length).toBeGreaterThan(0);
  }, 120_000);

  it("fails a step that writes to the value, with the TypeError of the line that wrote", async () => {
    scaffold(MENU, three("the menu is written to"));
    const summary = await run(3);
    expect(summary.failed).toBe(3);
    expect(output()).toMatch(/TypeError: Cannot add property 1, object is not extensible/u);
  }, 120_000);

  it.each([1, 3])("keeps an object with no prototype as one, and freezes every Date, with workers: %i", async (workers) => {
    scaffold(
      `export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      shapes: fixture(() => {
        const bare = Object.assign(Object.create(null) as Record<string, number>, { a: 1 });
        return { bare, again: [bare], groups: /(?<port>[0-9]+)/u.exec("4010")!.groups!, at: Object.freeze(new Date(0)), open: new Date(0) };
      }, { scope: "run" }),
    };
  },
});
root.Given("the shapes are read", ({ app }) => {
  const { bare, again, groups, at, open } = app.shapes;
  note("shapes:" + [Object.getPrototypeOf(bare) === null, again[0] === bare, Object.getPrototypeOf(groups) === null, groups["port"], Object.isFrozen(bare), Object.isFrozen(at), Object.isFrozen(open)].join());
});
`,
      three("the shapes are read")
    );
    const summary = await run(workers);
    expect(output()).not.toContain("AM25");
    expect([summary.total, summary.passed]).toEqual([3, 3]);
    expect(trace()).toEqual(Array<string>(3).fill("shapes:true,true,true,4010,true,true,true"));
  }, 120_000);

  // What a copy to a worker would drop or change is refused, so a value behaves the same with any number of workers.
  it.each([1, 3])("refuses a value a copy would not keep as it is, with workers: %i", async (workers) => {
    const values: Record<string, readonly [value: string, problem: string]> = {
      hidden: [`Object.defineProperty({}, "token", { value: "abc" })`, "hidden.token is a non-enumerable property"],
      part: [`new Uint8Array([1, 2, 3, 4]).subarray(1, 3)`, "part is a view of part of a larger buffer"],
      closed: [`Object.preventExtensions(new Uint8Array([1]))`, "closed is a Uint8Array that is not extensible"],
      wrapped: [`new Proxy({ a: 1 }, {})`, "wrapped is a Proxy"],
    };
    const names = Object.keys(values);
    scaffold(
      `export const root = defineSuite({
  fixtures({ fixture }) {
    return {
${names.map((name) => `      ${name}: fixture((): any => ${values[name]?.[0]}, { scope: "run" }),`).join("\n")}
    };
  },
});
${names.map((name) => `root.Given("${name} is read", ({ app }) => void app.${name});`).join("\n")}
`,
      Object.fromEntries(names.map((name) => [`src/features/${name}.feature`, feature(name, [[`${name} reads`, `${name} is read`]])]))
    );
    const summary = await run(workers);
    expect([summary.total, summary.failed]).toEqual([names.length, names.length]);
    expect(output()).toContain("AM2535");
    for (const [, problem] of Object.values(values)) {
      expect(output()).toContain(problem);
    }
  }, 120_000);

  it("fails every reader of a fixture whose factory failed, built once, as one worker does", async () => {
    scaffold(
      `export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      till: fixture(async () => {
        note("till");
        throw new Error("the till is locked");
      }, { scope: "run" }),
      cafe: fixture(() => ({ stop: () => undefined }) as unknown as { open: boolean }, { scope: "run" }),
    };
  },
});
root.Given("the till is read", ({ app }) => void app.till);
root.Given("the cafe is read", ({ app }) => void app.cafe);
`,
      { ...three("the till is read"), "src/features/d.feature": feature("D", [["not data", "the cafe is read"]]) }
    );
    const summary = await run(3);
    expect([summary.total, summary.failed]).toEqual([4, 4]);
    expect(trace()).toEqual(["till"]);
    expect(output().match(/AM2515: The run-scoped fixture "till" \(declared on "root"\) could not be created: the till is locked/gu)).toHaveLength(3);
    expect(output()).toContain('AM2535: The run fixture "cafe" of "root" returned something that is not data');
    expect(output()).toContain("cafe.stop is a function");
    expect(output()).not.toContain("AM2515: The run-scoped fixture \"cafe\"");
  }, 120_000);

  it("builds what a run fixture reads, in the command's process, for a worker that reads only the fixture", async () => {
    scaffold(
      `export const root = defineSuite({
  fixtures: ({ fixture, layers }) =>
    layers(
      { supplier: fixture(async () => { note("supplier"); await new Promise((resolve) => setTimeout(resolve, 30)); return "beans"; }, { scope: "run" }) },
      { menu: fixture(({ app, log }: any) => { note("menu"); log("the menu is published"); return { from: app.supplier }; }, { scope: "run" }) }
    ),
});
root.Given("the menu is read", ({ app }) => note("read:" + app.menu.from));
`,
      three("the menu is read")
    );
    const logged: string[] = [];
    const info = vi.spyOn(console, "info").mockImplementation((line: unknown) => void logged.push(String(line)));
    const summary = await run(3).finally(() => info.mockRestore());
    expect(summary.success).toBe(true);
    expect(trace().sort()).toEqual(["menu", "read:beans", "read:beans", "read:beans", "supplier"]);
    // No step is running in the command's process, so what the factory logs goes to the terminal.
    expect(logged).toEqual(["the menu is published"]);
  }, 120_000);

  it.each([1, 3])("fails the features a failed BeforeRun reaches, runs it once, and reports it once, with %i workers", async (workers) => {
    scaffold(
      `export const root = defineSuite({});
export const till = root.group("till", {});
root.Given("a step that passes", () => undefined);
till.BeforeRun({ name: "open the till" }, () => {
  note("open:" + process.pid);
  throw new Error("the drawer is jammed");
});
till.AfterRun(() => note("till-after-run"));
till.Given("the till is open", () => undefined);
`,
      {
        "src/groups/till/features/a.feature": feature("A", [["a opens", "the till is open"]]),
        "src/groups/till/features/b.feature": feature("B", [["b opens", "the till is open"]]),
        "src/features/c.feature": feature("C", [["c passes", "a step that passes"]]),
      },
      {
        "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({ default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] }, modules: { groups: { till: { root: "src/groups/till" } }, stepScoping: "scoped" } } });
`,
      }
    );
    const summary = await run(workers, { patterns: ["src/**/*.feature"] });
    expect([summary.total, summary.passed, summary.failed]).toEqual([3, 1, 2]);
    expect(trace()).toEqual([`open:${process.pid}`, "till-after-run"]);
    // The hook's own error is written once, under its name, with the line that threw.
    const text = output();
    expect(text.match(/Error: the drawer is jammed/gu)).toHaveLength(1);
    expect(text).toContain('✗ BeforeRun "open the till" of "till"');
    // Each scenario it reaches says which hook stopped it, and no more.
    expect(
      text.match(/BeforeRun "open the till" of "till" failed, so this scenario did not run\. Its error is reported once, under that hook\./gu)
    ).toHaveLength(2);
    expect(text).not.toContain("AM2534");
  }, 120_000);

  it("runs only the run hooks a feature with something to run reaches, and matches their tags", async () => {
    scaffold(
      `export const root = defineSuite({});
root.BeforeRun(() => note("always"));
root.BeforeRun({ tags: "@kitchen" }, () => note("kitchen"));
root.BeforeRun({ tags: "@cellar" }, () => note("cellar"));
root.AfterRun({ tags: "@cellar" }, () => note("cellar-after"));
root.Given("a step that passes", () => undefined);
`,
      {
        "src/features/a.feature": feature("A", [["a", "a step that passes"]], "@kitchen"),
        "src/features/b.feature": feature("B", [["b", "a step that passes"]]),
        "src/features/c.feature": feature("C", [["c", "a step that passes"]], "@cellar @closed"),
      }
    );
    // The third feature has nothing to run, so what only it reaches does not run.
    const summary = await run(3, { tags: "not @closed" });
    expect(summary.passed).toBe(2);
    expect(trace()).toEqual(["always", "kitchen"]);
  }, 120_000);

  // A node's run hooks belong to its own features: with none of them selected, or all of them skipped, they stay quiet.
  it.each([1, 3])("runs no run hook of a group or module with no feature to run, with workers: %i", async (workers) => {
    const nodes = ["till", "cellar", "shop", "vault"];
    scaffold(
      `export const root = defineSuite({});
export const till = root.group("till", {});
export const cellar = root.group("cellar", {});
export const shop = root.group("shop", {});
export const vault = shop.module("vault", {});
root.Given("a step that passes", () => undefined);
root.BeforeRun(() => note("root"));
${nodes.map((name) => `${name}.BeforeRun(() => note("${name}"));\n${name}.AfterRun(() => note("${name}-after"));`).join("\n")}
`,
      {
        "src/features/a.feature": feature("A", [["a", "a step that passes"]]),
        // Loaded, and left out by the tag expression.
        "src/groups/till/features/b.feature": feature("B", [["b", "a step that passes"]], "@closed"),
        // Loaded, and every scenario skipped: by the feature's tag, and by the scenario's own.
        "src/groups/cellar/features/c.feature": feature("C", [["c", "a step that passes"]], "@skip"),
        "src/groups/cellar/features/d.feature": "Feature: D\n\n  @skip\n  Scenario: d\n    Given a step that passes\n",
        // Not loaded: no pattern of the run matches it.
        "src/groups/shop/vault/features/e.feature": feature("E", [["e", "a step that passes"]]),
      },
      {
        "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({ default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] }, modules: { groups: { till: { root: "src/groups/till" }, cellar: { root: "src/groups/cellar" }, shop: { root: "src/groups/shop", modules: ["vault"] } }, stepScoping: "scoped" } } });
`,
      }
    );
    const patterns = ["src/features/*.feature", "src/groups/till/**/*.feature", "src/groups/cellar/**/*.feature"];
    const summary = await run(workers, { patterns, tags: "not @closed" });
    expect([summary.success, summary.passed, summary.skipped]).toEqual([true, 1, 2]);
    expect(trace()).toEqual(["root"]);
  }, 120_000);

  it("forks the workers after BeforeRun, so they inherit the environment as it is then", async () => {
    scaffold(
      `export const root = defineSuite({});
root.BeforeRun(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  process.env.RUN_STARTED_AT = "opening time";
});
root.Given("the variable is read", () => note(String(process.env.RUN_STARTED_AT)));
`,
      three("the variable is read")
    );
    await run(3);
    expect(trace()).toEqual(["opening time", "opening time", "opening time"]);
  }, 120_000);

  it("waits for a run fixture as for an asynchronous one: a read the scan cannot see is AM2517 and names it, ready(name) waits", async () => {
    scaffold(
      `export const root = defineSuite({
  fixtures({ fixture }) {
    return { menu: fixture(() => ({ drinks: ["mocha"] }), { scope: "run" }) };
  },
});
const drinksOf = (world: any): string[] => world["a" + "pp"]["me" + "nu"].drinks;
root.Given("a helper reads the menu", (world) => void drinksOf(world));
root.Given("the menu is awaited", async (world) => {
  const menu = await world.ready("menu");
  note(menu.drinks[0] + ":" + (await world.ready("menu") === menu));
});
`,
      {
        "src/features/a.feature": feature("A", [["a helper", "a helper reads the menu"]]),
        "src/features/b.feature": feature("B", [["awaited", "the menu is awaited"]]),
      }
    );
    const summary = await run(2);
    expect([summary.passed, summary.failed]).toEqual([1, 1]);
    expect(output()).toContain('AM2517');
    expect(output()).toContain('read the run fixture "menu" before it was ready');
    expect(output()).toContain('await ready("menu")');
    expect(trace()).toEqual(["mocha:true"]);
  }, 120_000);

  it("reads a run fixture from a BeforeAll, a worker fixture's factory and an AfterAll in a worker", async () => {
    scaffold(
      `export const root = defineSuite({
  fixtures: ({ fixture, layers }) =>
    layers(
      { menu: fixture(() => { note("built"); return { drink: "mocha" }; }, { scope: "run" }) },
      { cup: fixture(({ app }: any) => ({ holds: app.menu.drink }), { scope: "worker" }) }
    ),
});
root.BeforeAll(({ app }) => note("before-all:" + app.menu.drink));
root.AfterAll(({ app }) => note("after-all:" + app.menu.drink));
root.Given("the cup is read", ({ app }) => note("cup:" + app.cup.holds));
`,
      three("the cup is read")
    );
    const summary = await run(3);
    expect(output()).not.toContain("AM25");
    expect(summary.success).toBe(true);
    const lines = trace();
    expect(lines.filter((line) => line === "built")).toHaveLength(1);
    expect(lines.filter((line) => line === "cup:mocha")).toHaveLength(3);
    expect(lines.filter((line) => line === "before-all:mocha").length).toBeGreaterThan(0);
    expect(lines.filter((line) => line === "after-all:mocha").length).toBeGreaterThan(0);
  }, 120_000);

  it("refuses a run hook that reads a worker fixture with any number of workers", async () => {
    scaffold(
      `export const root = defineSuite({
  fixtures({ fixture }) {
    return { till: fixture(() => ({ open: true }), { scope: "worker" }) };
  },
});
root.BeforeRun(({ app }) => void app.till);
root.Given("a step that passes", () => undefined);
`,
      three("a step that passes")
    );
    for (const workers of [1, 3]) {
      printed = [];
      const summary = await run(workers);
      expect(summary.failed).toBe(3);
      expect(output()).toContain("AM2513");
    }
  }, 120_000);

  it("warns once, with AM2540, when a run fixture's value is over 8 MB encoded", async () => {
    scaffold(
      `export const root = defineSuite({
  fixtures({ fixture }) {
    return { catalogue: fixture(() => ({ text: "x".repeat(9 * 1024 * 1024) }), { scope: "run" }) };
  },
});
root.Given("the catalogue is read", ({ app }) => note(String(app.catalogue.text.length)));
`,
      three("the catalogue is read")
    );
    const summary = await run(3);
    expect(summary.success).toBe(true);
    expect(trace()).toEqual(Array.from({ length: 3 }, () => String(9 * 1024 * 1024)));
    const warnings = warned.filter((line) => line.includes("AM2540"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('The run fixture "catalogue" of "root"');
  }, 120_000);

  it("masks in a worker a secret that reached it in a run fixture's value", async () => {
    process.env.CAFE_PASSWORD = "flat-white-4013";
    scaffold(
      `export const root = defineSuite({
  env: defineEnv({ CAFE_PASSWORD: e.string().secret() }),
  fixtures({ fixture }) {
    return { login: fixture(({ env }) => ({ password: env.CAFE_PASSWORD }), { scope: "run" }) };
  },
});
root.Given("the password is printed", ({ app }) => {
  process.stdout.write("password " + app.login.password + "\\n");
});
`,
      three("the password is printed")
    );
    const summary = await run(3);
    expect(summary.success).toBe(true);
    expect(output()).toContain("password");
    expect(output()).not.toContain("flat-white-4013");
  }, 120_000);

  it("runs the run's teardown, and reports what failed in it, when the run is over", async () => {
    scaffold(
      `export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      menu: fixture(({ cleanup }) => {
        cleanup.add("close the menu", () => { throw new Error("the menu will not close"); });
        return { drink: "mocha" };
      }, { scope: "run" }),
    };
  },
});
root.AfterRun({ name: "lock up" }, () => { throw new Error("the door is stuck"); });
root.Given("the menu is read", ({ app }) => void app.menu);
`,
      three("the menu is read")
    );
    const summary = await run(3);
    expect(summary.passed).toBe(3);
    expect(summary.success).toBe(false);
    const failures = (summary.hookFailures ?? []).map((failure) => failure.error.message).join("\n");
    expect(failures).toContain("the door is stuck");
    expect(failures).toContain("the menu will not close");
  }, 120_000);

  it("writes to the Messages stream the run hooks of the command's process as a run in one process does", async () => {
    scaffold(MENU, three("the menu is read"));
    const hookStarts = async (workers: number): Promise<{ readonly workerId?: string }[]> => {
      const summary = await run(workers, { formats: ["messages:run.ndjson"] });
      expect(summary.success).toBe(true);
      const envelopes = readFileSync(join(dir, "run.ndjson"), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, any>);
      const hooks = new Map(envelopes.flatMap((envelope) => (envelope.hook ? [[envelope.hook.id as string, envelope.hook]] : [])));
      const started = envelopes.flatMap((envelope) => (envelope.testRunHookStarted ? [envelope.testRunHookStarted] : []));
      const finished = new Set(envelopes.flatMap((envelope) => (envelope.testRunHookFinished ? [envelope.testRunHookFinished.testRunHookStartedId as string] : [])));
      expect(started.filter((entry) => !finished.has(entry.id))).toEqual([]);
      expect(envelopes.at(-1)?.testRunFinished?.success).toBe(true);
      return started.filter((entry) => hooks.get(entry.hookId)?.name === "open the run");
    };
    const forked = await hookStarts(3);
    expect(forked.map((entry) => entry.workerId)).toEqual(forked.map(() => undefined));
    expect(forked).toHaveLength((await hookStarts(1)).length);
  }, 120_000);

  /** The built CLI in a process group of its own, sent Ctrl-C (as a terminal sends it) once `ready`, then let go. */
  const interrupt = async (ready: () => boolean): Promise<{ readonly code: number | null; readonly text: string }> => {
    const release = join(dir, "release");
    const child = spawn(process.execPath, [join(packageDir, "dist", "bin.cjs"), "run", "--standalone", "--workers", "2"], {
      cwd: dir,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, RUN_RELEASE: release, AUTOMETA_CACHE_DIR: join(dir, ".cache") },
    });
    let text = "";
    child.stdout?.on("data", (chunk: Buffer) => (text += chunk.toString()));
    child.stderr?.on("data", (chunk: Buffer) => (text += chunk.toString()));
    const exited = new Promise<number | null>((resolveExit) => child.on("close", (code) => resolveExit(code)));
    for (let waited = 0; waited < 300 && !ready(); waited += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(ready(), text).toBe(true);
    process.kill(-(child.pid as number), "SIGINT");
    await new Promise((resolve) => setTimeout(resolve, 500));
    writeFileSync(release, "go");
    return { code: await exited, text };
  };

  const WAIT = `const released = async (): Promise<void> => {
  for (let waited = 0; waited < 600 && !existsSync(process.env.RUN_RELEASE as string); waited += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};
`;

  // A process group needs a POSIX system.
  it.skipIf(process.platform === "win32")(
    "runs AfterRun and the run fixtures' cleanups after Ctrl-C, when the workers have ended",
    async () => {
      scaffold(
        `import { existsSync } from "node:fs";
${WAIT}export const root = defineSuite({
  fixtures({ fixture }) {
    return { menu: fixture(({ cleanup }) => { cleanup.add("menu down", () => note("menu-down")); return { drink: "mocha" }; }, { scope: "run" }) };
  },
});
root.AfterRun(({ app }) => note("after-run:" + app.menu.drink));
root.AfterAll(() => note("after-all"));
root.Given("the menu is read, and the step waits", async ({ app }) => {
  note("waiting:" + app.menu.drink);
  await released();
});
`,
        three("the menu is read, and the step waits")
      );
      const { code, text } = await interrupt(() => trace().filter((line) => line === "waiting:mocha").length === 2);
      expect(code, text).toBe(130);
      expect(trace().filter((line) => line !== "waiting:mocha")).toEqual(["after-all", "after-all", "after-run:mocha", "menu-down"]);
    },
    120_000
  );

  it.skipIf(process.platform === "win32")(
    "starts no worker after Ctrl-C during BeforeRun, and still runs AfterRun",
    async () => {
      scaffold(
        `import { existsSync } from "node:fs";
${WAIT}export const root = defineSuite({});
root.BeforeRun(async () => {
  note("opening");
  await released();
});
root.AfterRun(() => note("after-run"));
root.Given("a step that passes", () => note("step"));
`,
        three("a step that passes")
      );
      const { code, text } = await interrupt(() => trace().includes("opening"));
      expect(code, text).toBe(130);
      expect(trace()).toEqual(["opening", "after-run"]);
    },
    120_000
  );
});
