import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { autometa } from "../index";

const root = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "env-profiles");
const FEATURE = "Feature: Env\n  Scenario: S\n    Given a step\n";

async function transformFeature(): Promise<string> {
  const plugin = autometa({ legacy: true }) as unknown as {
    configResolved(config: { root: string }): Promise<void>;
    transform(code: string, id: string): { code?: string } | string | undefined;
  };
  await plugin.configResolved({ root });
  const out = plugin.transform(FEATURE, join(root, "features", "env.feature"));
  return typeof out === "string" ? out : (out?.code ?? "");
}

describe("vitest plugin environment selection (legacy transform)", () => {
  const saved = process.env.AUTOMETA_ENVIRONMENT;

  beforeEach(() => {
    delete process.env.AUTOMETA_ENVIRONMENT;
  });

  afterEach(() => {
    if (saved === undefined) {
      delete process.env.AUTOMETA_ENVIRONMENT;
    } else {
      process.env.AUTOMETA_ENVIRONMENT = saved;
    }
  });

  it("uses the default environment when AUTOMETA_ENVIRONMENT is not set", async () => {
    const code = await transformFeature();
    expect(code).toContain("default-steps");
    expect(code).not.toContain("ci-steps");
  });

  it("uses the environment named by AUTOMETA_ENVIRONMENT", async () => {
    process.env.AUTOMETA_ENVIRONMENT = "ci";
    const code = await transformFeature();
    expect(code).toContain("ci-steps");
    expect(code).not.toContain("default-steps");
  });
});
