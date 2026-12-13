import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  defineConfig,
  ENVIRONMENT_ENV_VAR,
  resolveEnvironmentOverride,
} from "../config";

const definition = () =>
  defineConfig({
    default: {
      runner: "vitest" as const,
      roots: { features: ["features"], steps: ["steps"] },
    },
    environments: {
      ci: { roots: { features: ["ci-features"], steps: ["steps"] } },
      staging: { roots: { features: ["staging-features"], steps: ["steps"] } },
    },
  });

describe("AUTOMETA_ENVIRONMENT", () => {
  const saved = process.env[ENVIRONMENT_ENV_VAR];

  beforeEach(() => {
    delete process.env[ENVIRONMENT_ENV_VAR];
  });

  afterEach(() => {
    if (saved === undefined) {
      delete process.env[ENVIRONMENT_ENV_VAR];
    } else {
      process.env[ENVIRONMENT_ENV_VAR] = saved;
    }
  });

  it("falls back to the default environment when nothing selects one", () => {
    expect(definition().resolve().environment).toBe("default");
  });

  it("selects the environment named by the variable", () => {
    process.env[ENVIRONMENT_ENV_VAR] = "ci";
    const resolved = definition().resolve();
    expect(resolved.environment).toBe("ci");
    expect(resolved.config.roots.features).toEqual(["ci-features"]);
  });

  it("ignores blank values", () => {
    process.env[ENVIRONMENT_ENV_VAR] = "   ";
    expect(definition().resolve().environment).toBe("default");
    expect(resolveEnvironmentOverride({})).toBeUndefined();
    expect(resolveEnvironmentOverride({ [ENVIRONMENT_ENV_VAR]: " ci " })).toBe("ci");
  });

  it("lets the explicit environment option win over the variable", () => {
    process.env[ENVIRONMENT_ENV_VAR] = "ci";
    expect(definition().resolve({ environment: "staging" }).environment).toBe("staging");
  });

  it("lets the variable win over the config's own selector", () => {
    process.env[ENVIRONMENT_ENV_VAR] = "ci";
    const config = defineConfig({
      default: {
        runner: "vitest" as const,
        roots: { features: ["features"], steps: ["steps"] },
      },
      environments: { ci: {}, staging: {} },
      environment: (selector) => selector.byLiteral("staging"),
    });
    expect(config.resolve().environment).toBe("ci");
    delete process.env[ENVIRONMENT_ENV_VAR];
    expect(config.resolve().environment).toBe("staging");
  });

  it("rejects an unknown environment with the available names", () => {
    process.env[ENVIRONMENT_ENV_VAR] = "nope";
    expect(() => definition().resolve()).toThrow(/AM1005: Unknown environment "nope"\..*default, ci, staging\./);
  });
});
