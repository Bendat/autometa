import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Ctrl-C as a user sends it, to `autometa perf` as a user starts it: the built CLI (`dist/bin.cjs`; build
 * `@autometa/cli` after changing the source). Until the features are registered Node's own SIGINT ends the process, a
 * synchronous loop in a config or step file included, with nothing sent; from then on Ctrl-C stops the load, and the
 * command exits 130 with the figures so far.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cliBin = join(packageDir, "dist", "bin.cjs");
const workRoot = join(packageDir, ".conformance", "perf-sigint");
/** What the project reads to hang: `config` or `registration`, or none. */
const SPIN_VARIABLE = "PERF_TEST_SPIN";

const files = (cafe: string): Record<string, string> => ({
  "autometa.config.ts": `import { writeFileSync } from "node:fs";
import { defineConfig } from "@autometa/config";

if (process.env.PERF_TEST_SPIN === "config") {
  writeFileSync("spinning", "config");
  for (;;);
}

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
  environments: {
    load: { perf: { targets: [${JSON.stringify(cafe)}], model: { kind: "closed", vus: 1, duration: "20s" }, grace: "1s" } },
  },
});
`,
  "src/suite.ts": `import { writeFileSync } from "node:fs";
import { defineSuite, httpClient } from "@autometa/autometa";

if (process.env.PERF_TEST_SPIN === "registration") {
  writeFileSync("spinning", "registration");
  for (;;);
}

export const root = defineSuite({
  fixtures() {
    return { http: httpClient(() => ({ baseUrl: ${JSON.stringify(cafe)} }), { scope: "worker" }) };
  },
});
root.When("I read the menu", async ({ http, ensure }) => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  ensure((await http.route("menu").get()).status).toBe(200);
});
`,
  "src/features/cafe.feature": `Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`,
});

// On Windows a child's kill("SIGINT") ends it at once, with no handler run: Node cannot send a child the console's
// Ctrl-C, so nothing here could tell the two halves apart.
describe.skipIf(process.platform === "win32")("Ctrl-C at autometa perf", () => {
  let server: Server;
  let cafe = "";
  let hits = 0;
  beforeAll(async () => {
    server = createServer((_request, response) => {
      hits += 1;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ items: ["espresso"] }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cafe = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(workRoot, { recursive: true, force: true });
  });

  /** Starts the command in a fresh project, and sends it SIGINT once `ready` says so. */
  const interrupted = async (name: string, spin: string, ready: (output: string, dir: string) => boolean) => {
    const dir = join(workRoot, name);
    rmSync(dir, { recursive: true, force: true });
    for (const [path, content] of Object.entries(files(cafe))) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content, "utf8");
    }
    const env: NodeJS.ProcessEnv = { ...process.env, AUTOMETA_CACHE_DIR: join(dir, ".cache"), NO_COLOR: "1" };
    for (const key of ["AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG", "AUTOMETA_ENVIRONMENT", "AUTOMETA_PERF_WORKER"]) {
      delete env[key];
    }
    if (spin === "") delete env[SPIN_VARIABLE];
    else env[SPIN_VARIABLE] = spin;
    const child = spawn(process.execPath, [cliBin, "perf", "--environment", "load"], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
    const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
      child.on("close", (code, signal) => resolve({ code, signal }))
    );
    const by = Date.now() + 30_000;
    while (!ready(output, dir) && Date.now() < by) await new Promise((resolve) => setTimeout(resolve, 20));
    const sentAt = Date.now();
    child.kill("SIGINT");
    const bound = setTimeout(() => child.kill("SIGKILL"), 10_000);
    const end = await closed;
    clearTimeout(bound);
    return { ...end, output, tookMs: Date.now() - sentAt };
  };

  it.each(["config", "registration"])(
    "ends at once, by Node's own Ctrl-C, from a synchronous loop in the %s, with nothing sent",
    { timeout: 60_000 },
    async (spin) => {
      const before = hits;
      const end = await interrupted(`spin-${spin}`, spin, (_, dir) => existsSync(join(dir, "spinning")));
      expect(end).toMatchObject({ code: null, signal: "SIGINT" });
      expect(end.tookMs).toBeLessThan(2000);
      expect(hits).toBe(before);
      expect(end.output).not.toContain("Mix");
    }
  );

  it("stops the load once it has started, and exits 130 with the figures so far", { timeout: 60_000 }, async () => {
    const before = hits;
    const end = await interrupted("load", "", () => hits > before + 2);
    expect(end).toMatchObject({ code: 130, signal: null });
    expect(end.output).toContain("The load was stopped before it ran its course: these figures cover what ran.");
  });
});
