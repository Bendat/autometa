import { DiagnosticError, isDiagnosticError } from "@autometa/errors";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineConfig, ENVIRONMENT_ENV_VAR} from "../config";

const withEnvironments = () =>
  defineConfig({
    default: {
      runner: "vitest" as const,
      roots: { features: ["features"], steps: ["steps"] },
    },
    environments: {
      ci: { roots: { features: ["ci-features"], steps: ["steps"] } },
    },
  });

const onlyDefault = () =>
  defineConfig({
    default: {
      runner: "vitest" as const,
      roots: { features: ["features"], steps: ["steps"] },
    },
  });

const caught = (run: () => unknown): Error & { code?: unknown; exitCode?: unknown } => {
  try {
    run();
  } catch (error) {
    return error as Error & { code?: unknown; exitCode?: unknown };
  }
  throw new Error("expected resolve() to throw");
};

describe("an environment the config does not define (AM1005)", () => {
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

  it("uses the code AM1005 and exit code 2", () => {
    const error = caught(() => withEnvironments().resolve({ environment: "staging" }));
    expect(error.code).toBe("AM1005");
    expect(error.exitCode).toBe(2);
  });

  it("is a DiagnosticError: the text without the code is `detail`, and `docs` is the code's section", () => {
    const error = caught(() => withEnvironments().resolve({ environment: "staging" }));
    expect(error).toBeInstanceOf(DiagnosticError);
    expect(isDiagnosticError(error)).toBe(true);
    expect((error as DiagnosticError).detail).toBe('Unknown environment "staging". Defined environments: default, ci.');
    expect((error as DiagnosticError).docs).toBe("https://bendat.github.io/autometa/docs/reference/error-codes#am1005");
  });

  it("names the environment and lists the defined ones, with no stack in the message", () => {
    const error = caught(() => withEnvironments().resolve({ environment: "staging" }));
    expect(error.message).toBe('AM1005: Unknown environment "staging". Defined environments: default, ci.');
  });

  it("lists only default when no environment is defined", () => {
    const error = caught(() => onlyDefault().resolve({ environment: "staging" }));
    expect(error.message).toBe('AM1005: Unknown environment "staging". Defined environments: default.');
  });

  it("suggests the closest defined name for a typo", () => {
    const config = defineConfig({
      default: { runner: "vitest" as const, roots: { features: ["features"], steps: ["steps"] } },
      environments: { staging: {} },
    });
    const error = caught(() => config.resolve({ environment: "stagin" }));
    expect(error.message).toBe(
      'AM1005: Unknown environment "stagin". Did you mean "staging"? Defined environments: default, staging.'
    );
  });

  it("gives no suggestion when no defined name is close", () => {
    const error = caught(() => withEnvironments().resolve({ environment: "production" }));
    expect(error.message).not.toContain("Did you mean");
  });

  it("is raised for a name read from AUTOMETA_ENVIRONMENT as well", () => {
    process.env[ENVIRONMENT_ENV_VAR] = "nope";
    const error = caught(() => withEnvironments().resolve());
    expect(error.message).toBe('AM1005: Unknown environment "nope". Defined environments: default, ci.');
  });
});
