import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-hook-error-redaction");

// Computed, because the turbo lint rule rejects a literal name that turbo.json does not declare.
const TOKEN_KEY = "CAFE_TILL_TOKEN";
const SECRET = "till-secret-9f3a7c21";
const MASK = `‹${TOKEN_KEY}›`;
const HELD = "__autometa_hook_error_redaction__";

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

interface Held {
  thrown?: { readonly value: unknown };
  afterStep?: { readonly value: unknown };
  after?: { readonly value: unknown };
}

/**
 * What a hook is told a step threw is the value as it was thrown, in process, with the secret in it: the redactor masks
 * what leaves the step for the report (the console and the message stream), not the value the hooks hold. Run for real,
 * so the step's own error goes through the same doors a project's does.
 */
describe("a secret in what a step throws, in a standalone run", () => {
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
    (globalThis as Record<string, unknown>)[HELD] = {} satisfies Held;
    for (const method of ["log", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        printed.push(stripVTControlCharacters(args.map(String).join(" ")));
      });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as Record<string, unknown>)[HELD];
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  const suiteThrowing = (expression: string): string => `import { defineEnv, defineSuite, e } from "@autometa/autometa";

const held = () => (globalThis as any)["${HELD}"];

export const root = defineSuite({
  env: defineEnv({ ${TOKEN_KEY}: e.string().secret() }),
});
root.Given("the till is checked", ({ env }: any) => {
  const thrown = ${expression};
  held().thrown = { value: thrown };
  throw thrown;
});
root.AfterStep(({ step }: any) => {
  held().afterStep = { value: step.error };
});
root.After(({ scenario }: any) => {
  held().after = { value: scenario.error };
});
`;

  const scaffold = (suite: string): void => {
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
      "src/features/till.feature": `Feature: Till
  Scenario: the token is checked
    Given the till is checked
`,
    };
    for (const [rel, content] of Object.entries(files)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const run = async (): Promise<{ readonly console: string; readonly messages: string; readonly held: Held }> => {
    const messagesFile = join(dir, "reports", "run.ndjson");
    const summary = await runFeatures({ cwd: dir, mode: "standalone", formats: [`messages:${messagesFile}`] });
    expect(summary.failed).toBe(1);
    return {
      console: printed.join("\n"),
      messages: readFileSync(messagesFile, "utf8"),
      held: (globalThis as Record<string, unknown>)[HELD] as Held,
    };
  };

  const expectRaw = (held: Held): unknown => {
    expect(held.thrown).toBeDefined();
    expect(held.afterStep?.value).toBe(held.thrown?.value);
    expect(held.after?.value).toBe(held.thrown?.value);
    return held.thrown?.value;
  };

  /** A report shows the mask where it shows the text; a thrown object is reported as `[object Object]`, with no text to mask. */
  const expectReportMasked = (result: { readonly console: string; readonly messages: string }, shown = true): void => {
    if (shown) {
      expect(result.console).toContain(MASK);
      expect(result.messages).toContain(MASK);
    }
    expect(result.console).not.toContain(SECRET);
    expect(result.messages).not.toContain(SECRET);
    expect(result.messages).not.toContain(Buffer.from(SECRET).toString("base64"));
  };

  it("gives the hooks the Error as thrown, and reports it masked", async () => {
    scaffold(suiteThrowing("new Error(`the till refused ${env." + TOKEN_KEY + "}`)"));
    const result = await run();
    const thrown = expectRaw(result.held) as Error;
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown.message).toContain(SECRET);
    expectReportMasked(result);
  }, 60_000);

  it("gives After the Error a Before hook threw as thrown, and reports it masked", async () => {
    scaffold(`import { defineEnv, defineSuite, e } from "@autometa/autometa";

const held = () => (globalThis as any)["${HELD}"];

export const root = defineSuite({
  env: defineEnv({ ${TOKEN_KEY}: e.string().secret() }),
});
root.Before(({ env }: any) => {
  const thrown = new Error(\`the till refused \${env.${TOKEN_KEY}}\`);
  held().thrown = { value: thrown };
  throw thrown;
});
root.Given("the till is checked", () => undefined);
root.After(({ scenario }: any) => {
  held().after = { value: scenario.error };
});
`);
    const result = await run();
    const thrown = result.held.thrown?.value as Error;
    expect(result.held.after?.value).toBe(thrown);
    expect(thrown.message).toContain(SECRET);
    expectReportMasked(result);
  }, 60_000);

  it.each([["BeforeStep"], ["AfterStep"]])("gives After the Error a %s hook threw as thrown, and reports it masked", async (hook) => {
    scaffold(`import { defineEnv, defineSuite, e } from "@autometa/autometa";

const held = () => (globalThis as any)["${HELD}"];

export const root = defineSuite({
  env: defineEnv({ ${TOKEN_KEY}: e.string().secret() }),
});
root.${hook}(({ env }: any) => {
  const thrown = new Error(\`the till refused \${env.${TOKEN_KEY}}\`);
  held().thrown = { value: thrown };
  throw thrown;
});
root.Given("the till is checked", () => undefined);
root.After(({ scenario }: any) => {
  held().after = { value: scenario.error };
});
`);
    const result = await run();
    const thrown = result.held.thrown?.value as Error;
    expect(result.held.after?.value).toBe(thrown);
    expect(thrown.message).toContain(SECRET);
    expectReportMasked(result);
  }, 60_000);

  it("gives the hooks the string as thrown, and reports it masked", async () => {
    scaffold(suiteThrowing("`the till refused ${env." + TOKEN_KEY + "}`"));
    const result = await run();
    const thrown = expectRaw(result.held) as string;
    expect(thrown).toContain(SECRET);
    expectReportMasked(result);
  }, 60_000);

  it("gives the hooks the object as thrown, and reports it masked", async () => {
    scaffold(suiteThrowing("{ code: 'E_TILL', authorization: 'Bearer ' + env." + TOKEN_KEY + " }"));
    const result = await run();
    const thrown = expectRaw(result.held) as { authorization: string };
    expect(thrown.authorization).toContain(SECRET);
    expectReportMasked(result, false);
  }, 60_000);
});
