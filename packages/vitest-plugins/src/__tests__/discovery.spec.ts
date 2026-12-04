import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { autometa } from "../index";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "discovery");
const FEATURE = "Feature: Deep\n  Scenario: S\n    Given a step\n";

async function transformFrom(viteRoot: string): Promise<string> {
  const plugin = autometa() as unknown as {
    configResolved(config: { root: string }): Promise<void>;
    transform(code: string, id: string): { code?: string } | string | undefined;
  };
  await plugin.configResolved({ root: viteRoot });
  const out = plugin.transform(FEATURE, join(viteRoot, "deep.feature"));
  return typeof out === "string" ? out : (out?.code ?? "");
}

describe("vitest plugin config discovery", () => {
  const saved = process.env.AUTOMETA_CONFIG;

  beforeEach(() => {
    delete process.env.AUTOMETA_CONFIG;
  });

  afterEach(() => {
    if (saved === undefined) {
      delete process.env.AUTOMETA_CONFIG;
    } else {
      process.env.AUTOMETA_CONFIG = saved;
    }
  });

  it("finds the config in a parent folder of the Vite root", async () => {
    const code = await transformFrom(join(fixtures, "app", "deep"));
    expect(code).toContain("found-steps");
    expect(code).not.toContain("other-steps");
  });

  it("uses the config named by AUTOMETA_CONFIG instead of searching", async () => {
    process.env.AUTOMETA_CONFIG = join(fixtures, "other", "autometa.config.ts");
    const code = await transformFrom(join(fixtures, "app", "deep"));
    expect(code).toContain("other-steps");
    expect(code).not.toContain("found-steps");
  });

  it("fails with AM1001 when AUTOMETA_CONFIG names a missing file", async () => {
    process.env.AUTOMETA_CONFIG = join(fixtures, "missing.config.ts");
    await expect(transformFrom(join(fixtures, "app", "deep"))).rejects.toThrow(/AM1001/);
  });
});
