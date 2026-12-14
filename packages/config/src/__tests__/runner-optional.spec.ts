import { describe, expect, it } from "vitest";

import { defineConfig } from "../config";
import { ExecutorConfigSchema, RunnerSchema } from "../schema";

const roots = { features: ["features"], steps: ["steps"] };

describe("the runner key", () => {
  it("is optional: a config with no runner is valid and resolves with none", () => {
    const resolved = defineConfig({ default: { roots } }).resolve();

    expect(resolved.config.runner).toBeUndefined();
    expect(resolved.config.roots.features).toEqual(["features"]);
  });

  it("accepts each host runner and \"standalone\", which names the built-in runtime", () => {
    for (const runner of ["vitest", "jest", "playwright", "standalone"] as const) {
      expect(defineConfig({ default: { runner, roots } }).resolve().config.runner).toBe(runner);
      expect(ExecutorConfigSchema.safeParse({ runner, roots }).success).toBe(true);
    }
    expect(RunnerSchema.safeParse("standalone").success).toBe(true);
  });

  it("still rejects a name that is not a runner", () => {
    expect(() => defineConfig({ default: { runner: "mocha", roots } } as never)).toThrow(/mocha|invalid/i);
    expect(ExecutorConfigSchema.safeParse({ runner: "mocha", roots }).success).toBe(false);
  });

  it("is kept when an environment does not name one, and replaced when it does", () => {
    const config = defineConfig({
      default: { runner: "vitest", roots },
      environments: { builtin: { runner: "standalone" }, plain: { test: { timeout: 5000 } } },
      environment: (env) => env.byLiteral("builtin"),
    });
    expect(config.resolve().config.runner).toBe("standalone");

    const plain = defineConfig({
      default: { runner: "vitest", roots },
      environments: { plain: { test: { timeout: 5000 } } },
      environment: (env) => env.byLiteral("plain"),
    });
    expect(plain.resolve().config.runner).toBe("vitest");
  });

  it("stays absent when an environment overrides other keys of a config with no runner", () => {
    const config = defineConfig({
      default: { roots },
      environments: { ci: { test: { timeout: 5000 } } },
      environment: (env) => env.byLiteral("ci"),
    });

    expect(config.resolve().config.runner).toBeUndefined();
  });
});
