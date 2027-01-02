import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * What `autometa perf` prints when it stops on an error, as a user starts it: the built CLI (`dist/bin.cjs`; build
 * `@autometa/cli` after changing the source). Every line it prints is masked, an error's included, whether this process
 * threw it or a worker sent it.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cliBin = join(packageDir, "dist", "bin.cjs");
const workRoot = join(packageDir, ".conformance", "perf-errors");
/** A secret by `reporting.redact`: made up, for this test. */
const TILL_CODE_VARIABLE = "CAFE_TILL_CODE";
const TILL_CODE = "tillcode-4417";

const files = (cafe: string, feature: string): Record<string, string> => ({
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] }, reporting: { redact: ["${TILL_CODE_VARIABLE}"] } },
  environments: {
    load: { perf: { targets: [${JSON.stringify(cafe)}], model: { kind: "closed", vus: 2, iterations: 4 }, grace: "1s" } },
  },
});
`,
  "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

// A worker that cannot load its steps, and says why with the till's code.
if (process.env.AUTOMETA_PERF_WORKER !== undefined && process.env.PERF_TEST_WORKER_THROWS === "1") {
  throw new Error("The till refused code " + process.env.${TILL_CODE_VARIABLE});
}

export const root = defineSuite({});
root.When("I pay with till {word}", () => undefined);
root.When("I pay", () => undefined);
`,
  "src/features/cafe.feature": feature,
});

describe("autometa perf, stopped on an error", () => {
  let server: Server;
  let cafe = "";
  beforeAll(async () => {
    server = createServer((_request, response) => response.end("{}"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cafe = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(workRoot, { recursive: true, force: true });
  });

  const perf = async (name: string, feature: string, args: readonly string[], env: NodeJS.ProcessEnv = {}) => {
    const dir = join(workRoot, name);
    rmSync(dir, { recursive: true, force: true });
    for (const [path, content] of Object.entries(files(cafe, feature))) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content, "utf8");
    }
    const childEnv: NodeJS.ProcessEnv = { ...process.env, AUTOMETA_CACHE_DIR: join(dir, ".cache"), NO_COLOR: "1", [TILL_CODE_VARIABLE]: TILL_CODE, ...env };
    for (const key of ["AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG", "AUTOMETA_ENVIRONMENT", "AUTOMETA_PERF_WORKER"]) {
      delete childEnv[key];
    }
    const child = spawn(process.execPath, [cliBin, "perf", "--environment", "load", ...args], { cwd: dir, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    return { code, stdout, stderr };
  };

  it("masks a scenario's name in the error its bad weight stops the command with (AM3604)", { timeout: 60_000 }, async () => {
    const { code, stdout, stderr } = await perf(
      "weight",
      `Feature: The café under load

  @perf:weight=0
  Scenario: Pay with till ${TILL_CODE}
    When I pay with till ${TILL_CODE}
`,
      []
    );
    expect(code).toBe(2);
    expect(stderr).toContain("AM3604");
    expect(stderr).toContain(`Pay with till ‹${TILL_CODE_VARIABLE}›`);
    expect(`${stdout}${stderr}`).not.toContain(TILL_CODE);
  });

  it("masks the error a worker sends as it stops the load", { timeout: 60_000 }, async () => {
    const { code, stdout, stderr } = await perf(
      "worker",
      `Feature: The café under load

  @perf
  Scenario: Pay
    When I pay
`,
      ["--workers", "2"],
      { PERF_TEST_WORKER_THROWS: "1" }
    );
    expect(code).not.toBe(0);
    expect(`${stdout}${stderr}`).toContain(`The till refused code ‹${TILL_CODE_VARIABLE}›`);
    expect(`${stdout}${stderr}`).not.toContain(TILL_CODE);
  });
});
