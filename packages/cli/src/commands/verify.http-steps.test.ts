import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { verifyProject } from "./verify";

/**
 * `autometa verify` on a project whose mapping (`@autometa/http/steps`) declares a key the mapping does not have (K1). The
 * refusal happens while the mapping file loads, so it is a load error: exit 3, reported as AM4501 (its own code, D-137) with the mapping file's
 * location. The scratch folder sits under this package's `.conformance`, so `@autometa/http` resolves from it.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "verify-http-steps");

const CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features"],
      steps: ["suite.ts", "steps/*.steps.ts"],
    },
  },
});
`;

const SUITE = `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
`;

const MAPPING = `import { defineHttpSteps } from "@autometa/http/steps";

export const orders = defineHttpSteps("orders", {
  responses: { order: "Place Order" },
  actions: {
    "I place an order": { request: "POST /orders", storeAs: "order", suceeds: 201 } as never,
  },
});
`;

const FEATURE = `Feature: Orders

  Scenario: A shopper places an order
    When I place an order
`;

const environmentKeys = ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG"];
const cleanEnv = (): NodeJS.ProcessEnv => {
  const env = { ...process.env };
  for (const key of environmentKeys) {
    delete env[key];
  }
  return env;
};

let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const write = (name: string, files: Record<string, string>): string => {
  const root = join(base, name);
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return root;
};

describe("verify: a mapping that declares an unknown key (K1)", () => {
  it("exits 3, and the mapping file's AM4501 text reaches the user with its line and the nearest key", async () => {
    const root = write("unknown-key", {
      "autometa.config.ts": CONFIG,
      "suite.ts": SUITE,
      "steps/orders.steps.ts": MAPPING,
      "features/orders.feature": FEATURE,
    });
    const { report, text } = await verifyProject({ cwd: root, env: cleanEnv() });

    // A diagnostic a file throws while it loads keeps its own code (D-137): AM4501, its text as the message, the mapping
    // file and line, and the mark that says the file did not load (exit 3). There is no AM1109 and no stack.
    expect(report.exitCode).toBe(3);
    expect(report.diagnostics.map((entry) => entry.code)).toEqual(["AM4501"]);
    const [finding] = report.diagnostics;
    expect(finding).toMatchObject({
      code: "AM4501",
      severity: "error",
      message: `steps/orders.steps.ts:6: 'I place an order': unknown key "suceeds" in an action. Did you mean "succeeds"? An action takes: args, keyword, request, operation, path, query, headers, withoutHeaders, body, envelope, message, attributes, table, returns, succeeds, fails, mustSucceed and storeAs.`,
      location: { file: "steps/orders.steps.ts", line: 6 },
      details: { loading: true },
    });
    expect(text).toContain("AM4501 error: steps/orders.steps.ts:6: 'I place an order': unknown key \"suceeds\" in an action.");
    expect(text).not.toContain("AM1109");
    expect(text).not.toMatch(/\n\s+at\s/u);
  });
});
