import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runPerf } from "./perf";
import { runFeatures } from "./run";

/**
 * A set-up hook that throws under a load still has what was set up torn down, in the order the standalone runtime ends it
 * in. The load does not start, and the command says what the hook threw, as before.
 */
const CAFE_URL_VARIABLE = "PERF_TEST_CAFE";
const LOG_VARIABLE = "PERF_TEST_CAFE_LOG";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "perf-set-up-failure");

const SUITE = (hooks: string) => `import { appendFileSync } from "node:fs";
import { defineSuite } from "@autometa/autometa";

const note = (what: string) =>
  appendFileSync(\`\${process.env.PERF_TEST_CAFE_LOG}/cleanups\`, \`\${what} \${process.env.AUTOMETA_WORKER ?? "-"} \${process.pid}\\n\`);

export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      menu: fixture(({ cleanup }) => (cleanup.add("withdraw the menu", () => note("menu-withdrawn")), { id: "menu-1" }), {
        scope: "run",
      }),
      till: fixture(({ cleanup }) => (cleanup.add("lock the till", () => note("till-locked")), { id: "till-1" }), {
        scope: "worker",
      }),
    };
  },
});
root.AfterAll(() => note("after-all"));
root.AfterRun(() => note("after-run"));
${hooks}
root.When("Maya reads the menu", () => undefined);
`;

const FEATURE = `Feature: The café under load

  @perf
  Scenario: Read the menu
    When Maya reads the menu
`;

const BEFORE_RUN = `root.BeforeRun(({ app }) => {
  void app.menu;
  throw new Error("the doors would not open");
});`;

const BEFORE_ALL = `root.BeforeAll(({ app }) => {
  void app.till;
  throw new Error("the oven would not light");
});`;

describe("a set-up hook that throws under a load", () => {
  let server: Server;
  let url = "";
  let dir = "";
  let counter = 0;
  let lines: string[] = [];

  beforeAll(async () => {
    rmSync(workRoot, { recursive: true, force: true });
    server = createServer((_, response) => response.end());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(workRoot, { recursive: true, force: true });
  });
  beforeEach(() => {
    lines = [];
    process.env[CAFE_URL_VARIABLE] = url;
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.AUTOMETA_CACHE_DIR;
    delete process.env[CAFE_URL_VARIABLE];
    delete process.env[LOG_VARIABLE];
  });

  /** A project of its own, with an empty log. */
  const project = (hooks: string) => {
    dir = join(workRoot, `project-${++counter}`);
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    process.env[LOG_VARIABLE] = join(dir, "log");
    const files = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
  environments: {
    load: { perf: { targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 4, iterations: 3 } } },
  },
});
`,
      "src/suite.ts": SUITE(hooks),
      "src/features/cafe.feature": FEATURE,
    };
    mkdirSync(join(dir, "log"), { recursive: true });
    for (const [path, content] of Object.entries(files)) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const logged = (): string[] => {
    const file = join(dir, "log", "cleanups");
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
  };
  /** What was torn down, in order, without which process did it. */
  const torn = (): string[] => logged().map((line) => line.split(" ")[0] as string);

  const perf = (workers: number) =>
    runPerf({
      cwd: dir,
      environment: "load",
      workers,
      write: (line) => void lines.push(line),
      live: () => undefined,
      interrupt: new AbortController().signal,
    });

  /** What the standalone runtime tears down for the same suite, in this process. */
  const standalone = async (hooks: string): Promise<string[]> => {
    project(hooks);
    const summary = await runFeatures({ cwd: dir, environment: "load", mode: "standalone", workers: 1 });
    expect(summary).toMatchObject({ success: false });
    return torn();
  };

  it.each([
    ["BeforeRun", BEFORE_RUN, "the doors would not open", "menu-withdrawn"],
    ["BeforeAll", BEFORE_ALL, "the oven would not light", "till-locked"],
  ])("tears down what was set up when %s throws, as a standalone run does", { timeout: 120_000 }, async (_, hooks, said, cleanup) => {
    const reference = await standalone(hooks);
    expect(reference.filter((each) => each === cleanup)).toHaveLength(1);
    for (const workers of [1, 2]) {
      project(hooks);
      await expect(perf(workers)).rejects.toThrow(said);
      expect(torn(), `with ${workers} worker(s)`).toEqual(reference);
    }
  });

  it("says a tear-down that failed beside what the hook threw", { timeout: 60_000 }, async () => {
    const warned = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    project(`${BEFORE_RUN}
root.AfterRun(() => {
  throw new Error("the lights stayed on");
});`);
    await expect(perf(1)).rejects.toThrow("the doors would not open");
    expect(warned.mock.calls.join("\n")).toContain('Teardown failed · hook "AfterRun"');
    expect(torn()).toContain("menu-withdrawn");
  });

  it("tears down in a worker whose own BeforeAll throws", { timeout: 120_000 }, async () => {
    project(`root.BeforeAll(({ app }) => {
  void app.till;
  if (process.env.AUTOMETA_WORKER) throw new Error("the oven would not light");
});`);
    // As for any worker lost before its share: with no figures, the default errorRate bound fails too.
    expect((await perf(2)).exitCode).toBe(8);
    expect(lines.join("\n")).toContain("stopped the load");
    expect(lines.join("\n")).toContain("the oven would not light");
    // Each process that built a till locked it once: the command's, and each worker that got as far as its set-up.
    const tills = logged().filter((line) => line.startsWith("till-locked"));
    expect(new Set(tills).size).toBe(tills.length);
    expect(tills.some((line) => line.split(" ")[1] !== "-")).toBe(true);
    expect(torn().filter((each) => each === "after-run")).toHaveLength(1);
  });
});
