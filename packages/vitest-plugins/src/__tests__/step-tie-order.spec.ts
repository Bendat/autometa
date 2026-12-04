import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { autometa } from "../index";

const root = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "env-profiles");

describe("vitest plugin step ordering (legacy transform)", () => {
  it("breaks equal-rank ties by registration order, not by comparing step ids", async () => {
    const plugin = autometa({ legacy: true }) as unknown as {
      configResolved(config: { root: string }): Promise<void>;
      transform(code: string, id: string): { code?: string } | string | undefined;
    };
    await plugin.configResolved({ root });
    const out = plugin.transform(
      "Feature: Ties\n  Scenario: S\n    Given a step\n",
      join(root, "features", "ties.feature")
    );
    const code = typeof out === "string" ? out : (out?.code ?? "");

    // "step-10".localeCompare("step-9") < 0, so an id comparison runs step-10 first.
    expect(code).not.toMatch(/\.id\)\.localeCompare\(/);
    expect(code).toContain("a.index - b.index");
  });
});
