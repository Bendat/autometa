import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";

import { defineConfig, NO_EXCLUDE_ENV_VAR } from "../config";
import { composeTagExpression } from "../tag-expression";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

const failure = (build: () => unknown): ZodError => {
  try {
    build();
  } catch (error) {
    if (error instanceof ZodError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected defineConfig to throw");
};

describe("test.exclude", () => {
  const saved = {
    AUTOMETA_TAGS: process.env.AUTOMETA_TAGS,
    CUCUMBER_FILTER_TAGS: process.env.CUCUMBER_FILTER_TAGS,
    AUTOMETA_NO_EXCLUDE: process.env.AUTOMETA_NO_EXCLUDE,
  };

  beforeEach(() => {
    for (const name of Object.keys(saved)) {
      delete process.env[name];
    }
  });

  afterEach(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  it("is kept as written, and is unset by default", () => {
    const config = defineConfig({ default: { ...base, test: { exclude: "@wip" } } });
    expect(config.resolve().config.test?.exclude).toBe("@wip");
    expect(defineConfig({ default: base }).resolve().config.test?.exclude).toBeUndefined();
  });

  it("leaves test.tagFilter alone: a selection and an exclusion are two keys", () => {
    const config = defineConfig({ default: { ...base, test: { tagFilter: "@smoke", exclude: "@wip" } } });
    expect(config.resolve().config.test).toEqual({ tagFilter: "@smoke", exclude: "@wip" });
  });

  it("an environment overrides it, and keeps the other test settings", () => {
    const config = defineConfig({
      default: { ...base, test: { exclude: "@wip", timeout: 5000 } },
      environments: { ci: { test: { exclude: "@wip or @local" } }, nightly: { test: { retries: 1 } } },
    });
    expect(config.resolve({ environment: "ci" }).config.test).toEqual({ exclude: "@wip or @local", timeout: 5000 });
    expect(config.resolve({ environment: "nightly" }).config.test?.exclude).toBe("@wip");
    expect(config.resolve().config.test?.exclude).toBe("@wip");
  });

  it("an environment can add one to a config that had none", () => {
    const config = defineConfig({ default: base, environments: { ci: { test: { exclude: "@local" } } } });
    expect(config.resolve({ environment: "ci" }).config.test?.exclude).toBe("@local");
    expect(config.resolve().config.test).toBeUndefined();
  });

  it("is left out of the resolved config by the noExclude option", () => {
    const config = defineConfig({ default: { ...base, test: { tagFilter: "@smoke", exclude: "@wip" } } });
    expect(config.resolve({ noExclude: true }).config.test).toEqual({ tagFilter: "@smoke" });
  });

  it("is left out of the resolved config by AUTOMETA_NO_EXCLUDE", () => {
    const config = defineConfig({ default: { ...base, test: { exclude: "@wip" } } });
    for (const value of ["1", "true"]) {
      process.env[NO_EXCLUDE_ENV_VAR] = value;
      expect(config.resolve().config.test?.exclude).toBeUndefined();
    }
    process.env[NO_EXCLUDE_ENV_VAR] = "";
    expect(config.resolve().config.test?.exclude).toBe("@wip");
  });

  it("treats an explicit noExclude as final: false keeps the exclusion whatever the process environment says", () => {
    const config = defineConfig({ default: { ...base, test: { exclude: "@wip" } } });
    process.env[NO_EXCLUDE_ENV_VAR] = "1";
    expect(config.resolve({ noExclude: false }).config.test?.exclude).toBe("@wip");
    expect(config.resolve({}).config.test?.exclude).toBeUndefined();
  });

  it("reads its variables from the env option when one is given, not from the process", () => {
    const config = defineConfig({ default: { ...base, test: { tagFilter: "@api", exclude: "@wip" } } });
    process.env[NO_EXCLUDE_ENV_VAR] = "1";
    process.env.AUTOMETA_TAGS = "@smoke";
    expect(config.resolve({ env: {} }).config.test).toEqual({ tagFilter: "@api", exclude: "@wip" });
    expect(config.resolve({ env: { AUTOMETA_NO_EXCLUDE: "1", CUCUMBER_FILTER_TAGS: "@slow" } }).config.test).toEqual({
      tagFilter: "@slow",
    });
  });

  it("is not dropped by a selection: --tags, AUTOMETA_TAGS and CUCUMBER_FILTER_TAGS replace only test.tagFilter", () => {
    const config = defineConfig({ default: { ...base, test: { tagFilter: "@api", exclude: "@wip" } } });
    expect(config.resolve({ tags: "@smoke" }).config.test).toEqual({ tagFilter: "@smoke", exclude: "@wip" });
    process.env.AUTOMETA_TAGS = "@smoke";
    expect(config.resolve().config.test).toEqual({ tagFilter: "@smoke", exclude: "@wip" });
  });

  it("is not an unknown key", async () => {
    const { findUnknownConfigKeys } = await import("../unknown-keys");
    const config = defineConfig({ default: { ...base, test: { exclude: "@wip" } } });
    expect(findUnknownConfigKeys(config.source ?? { default: base })).toEqual([]);
  });
});

describe("tag expressions in the config are parsed, not pattern-matched", () => {
  it.each([
    "@smoke",
    "not @wip",
    "(@api or @ui) and not @wip",
    "@smoke and (@a or (@b and not @c))",
    "not (@wip or @flaky)",
  ])("test.tagFilter and test.exclude accept %s", (expression) => {
    const config = defineConfig({ default: { ...base, test: { tagFilter: expression, exclude: expression } } });
    expect(config.resolve().config.test).toEqual({ tagFilter: expression, exclude: expression });
  });

  it.each(["tagFilter", "exclude"] as const)("test.%s refuses garbage with the parser's message and the config path", (key) => {
    const error = failure(() => defineConfig({ default: { ...base, test: { [key]: "(@a or @b" } } }));
    expect(error.issues).toHaveLength(1);
    expect(error.issues[0]?.path).toEqual(["default", "test", key]);
    expect(error.issues[0]?.message).toContain('Invalid tag expression "(@a or @b"');
    expect(error.issues[0]?.message).toContain("Unmatched (");
  });

  it("names the environment the bad expression is in", () => {
    const error = failure(() =>
      defineConfig({ default: base, environments: { ci: { test: { exclude: "@a @b" } } } })
    );
    expect(error.issues[0]?.path).toEqual(["environments", "ci", "test", "exclude"]);
    expect(error.issues[0]?.message).toContain("Expected operator");
  });

  it("explains a dangling operator, which the parser reports as an empty stack", () => {
    const error = failure(() => defineConfig({ default: { ...base, test: { exclude: "@wip and" } } }));
    expect(error.issues[0]?.message).toContain('Invalid tag expression "@wip and"');
    expect(error.issues[0]?.message).toContain("missing an operand");
  });

  it("an expression that is blank is refused too", () => {
    const error = failure(() => defineConfig({ default: { ...base, test: { exclude: "   " } } }));
    expect(error.issues[0]?.path).toEqual(["default", "test", "exclude"]);
  });
});

describe("composeTagExpression", () => {
  it("is the selection and not the exclusion, each in brackets", () => {
    expect(composeTagExpression("@smoke", "@wip")).toBe("(@smoke) and not (@wip)");
    expect(composeTagExpression("@a or @b", "@wip or @flaky")).toBe("(@a or @b) and not (@wip or @flaky)");
  });

  it("is only not (exclusion) when there is no selection", () => {
    expect(composeTagExpression(undefined, "@wip")).toBe("not (@wip)");
    expect(composeTagExpression("  ", "@wip")).toBe("not (@wip)");
  });

  it("is the selection when there is no exclusion, and nothing when there is neither", () => {
    expect(composeTagExpression("@smoke", undefined)).toBe("@smoke");
    expect(composeTagExpression("@smoke", " ")).toBe("@smoke");
    expect(composeTagExpression(undefined, undefined)).toBeUndefined();
  });
});
