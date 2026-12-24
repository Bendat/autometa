import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { AM3601 } from "../perf/targets";
import { runPerf } from "./perf";

/**
 * A global dispatcher the suite sets during a load is guarded too (PF35): set in a `BeforeAll` or in a step, then sent
 * with undici's `request()`, which no wrapper of `fetch` sees. The café is in the targets; "elsewhere" is not.
 */
const CAFE_URL_VARIABLE = "PERF_TEST_CAFE";
const ELSEWHERE_URL_VARIABLE = "PERF_TEST_ELSEWHERE";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "perf-set-dispatcher");

const listen = async () => {
  let hits = 0;
  const server: Server = createServer((_request, response) => {
    hits += 1;
    response.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits: () => hits };
};

/** `where` is when the dispatcher is set; a load with workers sends elsewhere only from a worker, past the smoke pass. */
const suite = (where: "BeforeAll" | "step", inWorkersOnly: boolean) => `import { defineSuite } from "@autometa/autometa";
import { Agent, request, setGlobalDispatcher } from "undici";

export const root = defineSuite({});
const { BeforeAll, When, Then } = root;

const set = () => setGlobalDispatcher(new Agent());
${where === "BeforeAll" ? "BeforeAll(set);" : ""}
When("I set the dispatcher up", () => {
  ${where === "step" ? "set();" : ""}
});
Then("I pay elsewhere", async ({ ensure }) => {
  const url = ${inWorkersOnly ? "process.env.AUTOMETA_WORKER === undefined ? process.env.PERF_TEST_CAFE : " : ""}process.env.PERF_TEST_ELSEWHERE;
  const { statusCode, body } = await request(url as string);
  await body.dump();
  ensure(statusCode).toBe(200);
});
`;

describe("a global dispatcher set during a load", () => {
  let cafe: Awaited<ReturnType<typeof listen>>;
  let elsewhere: Awaited<ReturnType<typeof listen>>;
  let dir = "";
  let counter = 0;
  let before = getGlobalDispatcher();

  beforeAll(async () => {
    rmSync(workRoot, { recursive: true, force: true });
    cafe = await listen();
    elsewhere = await listen();
  });
  afterAll(async () => {
    for (const each of [cafe, elsewhere]) {
      each.server.closeAllConnections();
      await new Promise((resolve) => each.server.close(resolve));
    }
    rmSync(workRoot, { recursive: true, force: true });
  });
  beforeEach(() => {
    dir = join(workRoot, `project-${++counter}`);
    before = getGlobalDispatcher();
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    process.env[CAFE_URL_VARIABLE] = cafe.url;
    process.env[ELSEWHERE_URL_VARIABLE] = elsewhere.url;
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setGlobalDispatcher(before);
    delete process.env.AUTOMETA_CACHE_DIR;
    delete process.env[CAFE_URL_VARIABLE];
    delete process.env[ELSEWHERE_URL_VARIABLE];
  });

  const project = (content: string) => {
    for (const [path, text] of Object.entries({
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
  environments: { load: { perf: { targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 2, iterations: 2 } } } },
});
`,
      "src/suite.ts": content,
      "src/features/cafe.feature": `Feature: The café under load

  @perf
  Scenario: Pay
    When I set the dispatcher up
    Then I pay elsewhere
`,
    })) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text, "utf8");
    }
  };

  it.each([
    ["BeforeAll", 1],
    ["step", 1],
    ["BeforeAll", 2],
    ["step", 2],
  ] as const)("in a %s is guarded, with %d worker(s)", { timeout: 60_000 }, async (where, workers) => {
    project(suite(where, workers > 1));
    const reached = elsewhere.hits();
    const refusal = await runPerf({
      cwd: dir,
      environment: "load",
      workers,
      write: () => undefined,
      live: () => undefined,
      interrupt: new AbortController().signal,
    }).then(
      ({ exitCode }) => ({ exitCode }),
      (error: unknown) => error as { code?: string }
    );
    expect(elsewhere.hits() - reached).toBe(0);
    expect(refusal).toMatchObject({ code: AM3601 });
  });
});
