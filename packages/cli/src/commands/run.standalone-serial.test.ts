/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the processes it starts */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-standalone-serial");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_WORKERS",
  "SERIAL_TRACE",
  "SERIAL_WAIT",
  "SERIAL_DOWN_MS",
  "CI",
];

/**
 * `@serial` and `test.serial` (D-146): with workers, the parallel files run first, every worker but one is ended, and the serial
 * files run one after another on the worker that is left. Driven in this process, like the workers spec: the built worker entry
 * (`dist/worker.cjs`) is forked, so `@autometa/cli` has to be built first.
 */
describe("the serial phase of a standalone run with workers", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;
  let printed: string[] = [];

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
    process.env.SERIAL_TRACE = join(dir, "trace.txt");
    printed = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      printed.push(stripVTControlCharacters(args.map(String).join(" ")));
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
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

  /** One step for each file name: it notes when the file begins and finishes, and takes a moment between. */
  const NAMES = ["a", "b", "c", "e", "f", "g"] as const;

  const scaffold = (files: Record<string, string>, test = ""): void => {
    const all: Record<string, string> = {
      "package.json": `{ "name": "serial-project", "private": true, "type": "module" }\n`,
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] }${test ? `, test: { ${test} }` : ""} },
});
`,
      "src/suite.ts": `import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { defineSuite } from "@autometa/autometa";
import { registerSecrets } from "@autometa/env";

const trace = process.env.SERIAL_TRACE as string;
const note = (line: string): void => appendFileSync(trace, line + "\\n");
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      // One for each worker process, closed when the worker ends.
      till: fixture(({ cleanup }) => {
        note("till:" + process.pid);
        // A teardown that holds what it uses for a while, when the test asks (SERIAL_DOWN_MS): a port, a database.
        cleanup.add("close the till", async () => {
          await pause(Number(process.env.SERIAL_DOWN_MS ?? "0"));
          note("till-down:" + process.pid);
        });
        return {};
      }, { scope: "worker" }),
    };
  },
});
const { Given } = root;

for (const name of ${JSON.stringify(NAMES)}) {
  Given("the file " + name + " runs", async ({ app }: { app: { till: object } }) => {
    void app.till;
    note("begin:" + name + ":" + process.pid);
    // Each parallel file holds its worker until both workers have a file, so that each worker is handed one of them.
    if (process.env.SERIAL_WAIT === "1" && "bc".includes(name)) {
      const busy = trace + ".busy";
      appendFileSync(busy, process.pid + "\\n");
      for (let waited = 0; waited < 600 && new Set(readFileSync(busy, "utf8").split("\\n").filter(Boolean)).size < 2; waited += 1) {
        await pause(50);
      }
    }
    await pause(150);
    note("finish:" + name + ":" + process.pid);
  });
}
Given("the file a kills its process", ({ app }: { app: { till: object } }) => {
  void app.till;
  note("begin:a:" + process.pid);
  process.kill(process.pid, "SIGKILL");
});
Given("a step leaks a secret only the worker knows", () => {
  registerSecrets({ TILL_TOKEN: "worker-only-secret-1234" });
  process.stdout.write("the till token is worker-only-secret-1234\\n");
});
`,
      ...files,
    };
    for (const [rel, content] of Object.entries(all)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const feature = (title: string, name: string, tag = "", step = `the file ${name} runs`): string =>
    `${tag ? `${tag}\n` : ""}Feature: ${title}\n\n  Scenario: ${title} runs\n    Given ${step}\n`;

  /** The files the standard project has: b and c are parallel, a is `@serial`, e and f are serial through the config. */
  const project = (): Record<string, string> => ({
    "src/features/a-till.feature": feature("A till", "a", "@serial"),
    "src/features/b-orders.feature": feature("B orders", "b"),
    "src/features/c-bills.feature": feature("C bills", "c"),
    "src/features/d-billing/e-ledger.feature": feature("E ledger", "e"),
    "src/features/d-billing/f-refunds.feature": feature("F refunds", "f"),
  });

  const trace = (): string[] => (existsSync(join(dir, "trace.txt")) ? readFileSync(join(dir, "trace.txt"), "utf8").split("\n").filter(Boolean) : []);
  const output = (): string[] => printed.flatMap((entry) => entry.split("\n")).map((text) => text.trimEnd());
  const headings = (): string[] => output().filter((line) => line.startsWith("Feature: "));

  it("runs the parallel files first, ends every worker but one, and runs the serial files alone on the one that is left", async () => {
    scaffold(project(), `serial: ["src/features/d-billing"]`);
    process.env.SERIAL_WAIT = "1";
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 2 });
    expect(summary.success).toBe(true);
    expect(summary.passed).toBe(5);

    const lines = trace();
    const events = lines.filter((line) => /^(begin|finish):/u.test(line)).map((line) => line.split(":"));
    const firstSerial = events.findIndex(([, name]) => name !== "b" && name !== "c");
    expect(firstSerial).toBeGreaterThan(0);
    // Every parallel file is over before a serial one begins, and each runs on its own worker.
    const parallel = events.slice(0, firstSerial);
    expect(parallel.map(([kind, name]) => `${kind}:${name}`).sort()).toEqual(["begin:b", "begin:c", "finish:b", "finish:c"]);
    expect(new Set(parallel.map(([, , pid]) => pid)).size).toBe(2);
    // The serial files run one after another, in file order, none beside another: begin, finish, begin, finish.
    const serial = events.slice(firstSerial);
    expect(serial.map(([kind, name]) => `${kind}:${name}`)).toEqual(["begin:a", "finish:a", "begin:e", "finish:e", "begin:f", "finish:f"]);
    // They run on one worker, one of the two that ran the parallel files.
    const survivor = new Set(serial.map(([, , pid]) => pid));
    expect(survivor.size).toBe(1);
    expect(new Set(parallel.map(([, , pid]) => pid))).toContain([...survivor][0]);
    // The other worker was ended, and its teardown ran, before the serial phase began.
    const other = [...new Set(parallel.map(([, , pid]) => pid))].find((pid) => !survivor.has(pid));
    const downAt = lines.indexOf(`till-down:${other}`);
    expect(downAt).toBeGreaterThan(-1);
    expect(downAt).toBeLessThan(lines.findIndex((line) => line.startsWith("begin:a:")));
    // The survivor's teardown runs once, at the end.
    const survivorDown = lines.indexOf(`till-down:${[...survivor][0]}`);
    expect(survivorDown).toBeGreaterThan(lines.findIndex((line) => line.startsWith("finish:f:")));
  }, 120_000);

  it("starts the serial phase only after the workers that were ended have finished their teardown", async () => {
    scaffold(project(), `serial: ["src/features/d-billing"]`);
    process.env.SERIAL_WAIT = "1";
    // The worker that is ended holds what it uses for 400 ms in its worker fixture's cleanup, as an AfterAll might.
    process.env.SERIAL_DOWN_MS = "400";
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 2 });
    expect(summary.success).toBe(true);

    const lines = trace();
    const firstSerial = lines.findIndex((line) => line.startsWith("begin:a:"));
    const pids = [...new Set(lines.filter((line) => /^begin:[bc]:/u.test(line)).map((line) => line.split(":")[2]))];
    const survivor = lines[firstSerial]?.split(":")[2];
    const retired = pids.find((pid) => pid !== survivor);
    expect(retired).toBeDefined();
    // The retiring worker's teardown is over before the first serial scenario starts: nothing it held is still in use.
    const retiredDown = lines.indexOf(`till-down:${retired}`);
    expect(retiredDown).toBeGreaterThan(-1);
    expect(retiredDown).toBeLessThan(firstSerial);
    // And the serial files still run on the survivor alone, in order.
    expect(headings()).toEqual(["Feature: B orders", "Feature: C bills", "Feature: A till", "Feature: E ledger", "Feature: F refunds"]);
  }, 120_000);

  it("shows the number of workers that ran, when fewer than were asked for, in the summary", async () => {
    // Two files are not serial, six workers are asked for: two are forked.
    scaffold(project(), `serial: ["src/features/d-billing"]`);
    await runFeatures({ cwd: dir, mode: "standalone", workers: 6 });
    expect(output().find((line) => line.startsWith("Environment: "))).toMatch(/\| Workers: 2$/u);
  }, 120_000);

  it("prints the files in the order they were handed out: the serial files last, in file order", async () => {
    scaffold(project(), `serial: ["src/features/d-billing"]`);
    await runFeatures({ cwd: dir, mode: "standalone", workers: 2 });
    expect(headings()).toEqual(["Feature: B orders", "Feature: C bills", "Feature: A till", "Feature: E ledger", "Feature: F refunds"]);
  }, 120_000);

  it("does nothing with one worker: the order is the file order, in this process", async () => {
    scaffold(project(), `serial: ["src/features/d-billing"]`);
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 1 });
    expect(summary.success).toBe(true);
    expect(headings()).toEqual(["Feature: A till", "Feature: B orders", "Feature: C bills", "Feature: E ledger", "Feature: F refunds"]);
    expect(trace().filter((line) => line.startsWith("begin:")).map((line) => line.split(":")[1])).toEqual(["a", "b", "c", "e", "f"]);
    expect(new Set(trace().filter((line) => line.startsWith("begin:")).map((line) => line.split(":")[2]))).toEqual(new Set([String(process.pid)]));
  }, 120_000);

  it("runs every file on one worker, in file order, when every file is serial", async () => {
    scaffold(
      {
        "src/features/a-till.feature": feature("A till", "a", "@serial"),
        "src/features/b-orders.feature": feature("B orders", "b", "@serial"),
        "src/features/c-bills.feature": feature("C bills", "c", "@serial"),
      },
      ""
    );
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 3 });
    expect(summary.success).toBe(true);
    const begun = trace().filter((line) => line.startsWith("begin:"));
    expect(begun.map((line) => line.split(":")[1])).toEqual(["a", "b", "c"]);
    expect(new Set(begun.map((line) => line.split(":")[2])).size).toBe(1);
    expect(trace().filter((line) => line.startsWith("till:"))).toHaveLength(1);
    expect(headings()).toEqual(["Feature: A till", "Feature: B orders", "Feature: C bills"]);
  }, 120_000);

  it("takes the features under a hidden folder out with the project root, as it does those under any other folder", async () => {
    // `.specs/features` is a root like any other: a dot in a folder's name does not keep its features out of `test.serial`.
    scaffold(
      {
        "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: [".specs/features", "features"], steps: ["src/suite.ts"] }, test: { serial: ["."] } },
});
`,
        ".specs/features/a-till.feature": feature("A till", "a"),
        ".specs/features/b-orders.feature": feature("B orders", "b"),
        "features/c-bills.feature": feature("C bills", "c"),
      },
      ""
    );
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 3 });
    expect(summary.success).toBe(true);
    expect(summary.passed).toBe(3);
    // Every file is serial, so one worker runs them all, one after another: none of the hidden ones ran beside another.
    const begun = trace().filter((line) => line.startsWith("begin:"));
    expect(begun.map((line) => line.split(":")[1]).sort()).toEqual(["a", "b", "c"]);
    expect(new Set(begun.map((line) => line.split(":")[2])).size).toBe(1);
    expect(trace().filter((line) => line.startsWith("till:"))).toHaveLength(1);
  }, 120_000);

  it("takes a file out for a @serial tag on a scenario, a rule or an Examples block, whichever one carries it", async () => {
    scaffold({
      "src/features/a-scenario.feature": `Feature: A scenario\n\n  Scenario: Untagged\n    Given the file a runs\n\n  @serial\n  Scenario: Tagged\n    Given the file a runs\n`,
      "src/features/b-plain.feature": feature("B plain", "b"),
      "src/features/c-rule.feature": `Feature: C rule\n\n  @serial\n  Rule: Alone\n    Scenario: In the rule\n      Given the file c runs\n`,
      "src/features/e-examples.feature": `Feature: E examples\n\n  Scenario Outline: Rows <n>\n    Given the file e runs\n\n    @serial\n    Examples:\n      | n |\n      | 1 |\n`,
      "src/features/f-plain.feature": feature("F plain", "f"),
    });
    await runFeatures({ cwd: dir, mode: "standalone", workers: 2 });
    expect(headings()).toEqual(["Feature: B plain", "Feature: F plain", "Feature: A scenario", "Feature: C rule", "Feature: E examples"]);
  }, 120_000);

  it("goes on with the serial files on a new worker when the one running a serial file dies", async () => {
    scaffold(
      {
        "src/features/a-till.feature": feature("A till", "a", "@serial", "the file a kills its process"),
        "src/features/b-orders.feature": feature("B orders", "b"),
        "src/features/c-bills.feature": feature("C bills", "c", "@serial"),
        "src/features/e-ledger.feature": feature("E ledger", "e"),
      },
      ""
    );
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 2 });
    expect(summary.success).toBe(false);
    expect([summary.total, summary.passed, summary.failed]).toEqual([4, 3, 1]);
    expect(summary.scenarios.find((scenario) => scenario.name === "A till runs")?.error).toMatchObject({ code: "AM3501" });
    expect(summary.scenarios.find((scenario) => scenario.name === "C bills runs")?.status).toBe("passed");
    const begun = trace().filter((line) => line.startsWith("begin:")).map((line) => line.split(":")[1]);
    expect(begun.indexOf("a")).toBeGreaterThan(begun.indexOf("b"));
    expect(begun.indexOf("c")).toBeGreaterThan(begun.indexOf("a"));
  }, 120_000);

  it("masks what a worker writes with the secrets that worker registered, before the text leaves it", async () => {
    scaffold({
      "src/features/a.feature": feature("A", "a", "", "a step leaks a secret only the worker knows"),
      "src/features/b.feature": feature("B", "b", "", "a step leaks a secret only the worker knows"),
    });
    await runFeatures({ cwd: dir, mode: "standalone", workers: 2 });
    const text = output().join("\n");
    expect(text).not.toContain("worker-only-secret-1234");
    expect(output().filter((line) => /^\[\d\] the till token is ‹TILL_TOKEN›$/u.test(line))).toHaveLength(2);
  }, 120_000);

  describe("the status line (D-148 item 3)", () => {
    /** Standard output as a terminal: every raw write is kept, and it says it is a terminal 100 columns wide. */
    const asTerminal = (): { readonly raw: string[]; restore(): void } => {
      const raw: string[] = [];
      const original = process.stdout.write;
      const had = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
      process.stdout.write = ((chunk: string | Uint8Array): boolean => {
        raw.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
        return true;
      }) as typeof process.stdout.write;
      Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
      Object.defineProperty(process.stdout, "columns", { value: 100, configurable: true });
      return {
        raw,
        restore() {
          process.stdout.write = original;
          if (had) {
            Object.defineProperty(process.stdout, "isTTY", had);
          } else {
            delete (process.stdout as { isTTY?: boolean }).isTTY;
          }
          delete (process.stdout as { columns?: number }).columns;
        },
      };
    };

    it("is drawn on a terminal while workers run, and is gone when the run ends", async () => {
      scaffold(project(), `serial: ["src/features/d-billing"]`);
      const terminal = asTerminal();
      try {
        await runFeatures({ cwd: dir, mode: "standalone", workers: 2 });
      } finally {
        terminal.restore();
      }
      const drawn = terminal.raw.map((text) => stripVTControlCharacters(text)).filter((text) => text.startsWith("Running "));
      expect(drawn.length).toBeGreaterThan(0);
      expect(drawn.at(0)).toMatch(/^Running \d of 5 features on 2 workers · \d+ passed/u);
      expect(drawn.some((text) => /^Running 5 of 5 features on 2 workers · \d+ passed/u.test(text))).toBe(true);
      // The line is erased last, so what the run prints after it (the summary) is not beside it.
      expect(terminal.raw.at(-1)).toBe("\r\u001B[2K");
    }, 120_000);

    it("is not drawn when output is not a terminal, and not with one worker", async () => {
      scaffold(project(), `serial: ["src/features/d-billing"]`);
      const piped = asTerminal();
      Object.defineProperty(process.stdout, "isTTY", { value: false, configurable: true });
      try {
        await runFeatures({ cwd: dir, mode: "standalone", workers: 2 });
      } finally {
        piped.restore();
      }
      expect(piped.raw.filter((text) => text.includes("Running "))).toEqual([]);

      const terminal = asTerminal();
      try {
        await runFeatures({ cwd: dir, mode: "standalone", workers: 1 });
      } finally {
        terminal.restore();
      }
      expect(terminal.raw.filter((text) => text.includes("Running "))).toEqual([]);
    }, 120_000);
  });
});
