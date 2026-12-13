import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { verifyProject } from "./verify";

/**
 * `autometa verify` on a project whose mapping (`@autometa/http/steps`) declares a key the mapping does not have (K1). The
 * refusal happens while the mapping file loads, so it is a load error: exit 3, with the AM4501 text and the mapping file's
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

    // A file that throws while it loads is AM1109 (exit 3), and the error it threw, AM4501, is its detail with the line.
    expect(report.exitCode).toBe(3);
    const finding = report.diagnostics.find((entry) => entry.code === "AM1109");
    expect(finding?.location?.file).toBe("steps/orders.steps.ts");
    const detail = (finding?.details as { detail?: string } | undefined)?.detail ?? "";
    expect(detail).toContain(
      `AM4501: steps/orders.steps.ts:3: 'I place an order': unknown key "suceeds" in an action. Did you mean "succeeds"? An action takes: args, keyword, request, operation, path, query, headers, withoutHeaders, body, table, returns, succeeds, fails and storeAs.`
    );
    expect(text).toContain("AM4501: steps/orders.steps.ts:3: 'I place an order': unknown key \"suceeds\" in an action.");
  });
});
