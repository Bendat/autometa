import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-standalone-redaction");

// Computed, because the turbo lint rule rejects a literal name that turbo.json does not declare. The key is declared
// secret in the project, so its value is registered with the redactor the first time a node reads its env.
const TOKEN_KEY = "CAFE_TILL_TOKEN";
const SECRET = "till-secret-9f3a7c21";
const MASK = `‹${TOKEN_KEY}›`;

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  TOKEN_KEY,
];

/**
 * A registered secret in an assertion that fails in a step of a project run with `autometa run --standalone`: what the
 * console prints, and what the Cucumber Messages stream (`--format messages`) holds, show the mask and never the value.
 * The failure is made three ways, because each reaches the runner by a different road: a hard assertion, an
 * `ensure.soft` in a hard node (collected, and thrown by the step's finalizer after the handler returned) and a soft
 * node's aggregate.
 */
describe("a secret in a failed assertion, in a standalone run", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;
  let printed: string[] = [];

  beforeAll(() => {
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
    process.env[TOKEN_KEY] = SECRET;
    dir = join(workRoot, `project-${++counter}`);
    mkdirSync(dir, { recursive: true });
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    printed = [];
    for (const method of ["log", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        printed.push(stripVTControlCharacters(args.map(String).join(" ")));
      });
    }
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

  const scaffold = (suite: string, feature: string): void => {
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features"], steps: ["src/suite.ts"] },
  },
});
`,
      "src/suite.ts": suite,
      "src/features/till.feature": feature,
    };
    for (const [rel, content] of Object.entries(files)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  /** Runs the project and returns what the run printed and what its message stream holds. */
  const run = async (): Promise<{ readonly console: string; readonly messages: string; readonly failed: number }> => {
    const messagesFile = join(dir, "reports", "run.ndjson");
    const summary = await runFeatures({ cwd: dir, mode: "standalone", formats: [`messages:${messagesFile}`] });
    return { console: printed.join("\n"), messages: readFileSync(messagesFile, "utf8"), failed: summary.failed };
  };

  const suiteWith = (declaration: string, body: string): string => `import { defineEnv, defineSuite, e } from "@autometa/autometa";

export const root = defineSuite({
  env: defineEnv({ ${TOKEN_KEY}: e.string().secret() }),${declaration}
});
root.Given("the till is checked", ({ env, ensure }: any) => {
${body}
});
`;
  const feature = `Feature: Till
  Scenario: the token is checked
    Given the till is checked
`;

  const expectMasked = (result: { readonly console: string; readonly messages: string; readonly failed: number }): void => {
    expect(result.failed).toBe(1);
    expect(result.console).toContain(MASK);
    expect(result.console).not.toContain(SECRET);
    // Whatever way the stream encodes a secret, the value is in none of them: as written, in JSON and in base64.
    expect(result.messages).toContain(MASK);
    expect(result.messages).not.toContain(SECRET);
    expect(result.messages).not.toContain(Buffer.from(SECRET).toString("base64"));
  };

  it("masks a hard assertion", async () => {
    scaffold(suiteWith("", `  ensure(env.${TOKEN_KEY}).toBe("another token");`), feature);
    expectMasked(await run());
  }, 60_000);

  it("masks the aggregate of ensure.soft in a hard node, which is made when the step ends", async () => {
    scaffold(
      suiteWith(
        "",
        `  ensure.soft(env.${TOKEN_KEY}).toBe("another token");
  ensure.soft({ authorization: "Bearer " + env.${TOKEN_KEY} }).toEqual({ authorization: "Bearer none" });`
      ),
      feature
    );
    expectMasked(await run());
  }, 60_000);

  it("masks the aggregate of a soft node", async () => {
    scaffold(
      suiteWith(
        `
  assertions: { mode: "soft" },`,
        `  ensure(env.${TOKEN_KEY}).toBe("another token");
  ensure({ token: env.${TOKEN_KEY} }).toEqual({ token: "none" });`
      ),
      feature
    );
    expectMasked(await run());
  }, 60_000);
});
