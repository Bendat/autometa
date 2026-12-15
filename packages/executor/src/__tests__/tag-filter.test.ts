import { TagExpressionError } from "@autometa/project/pure";
import { afterEach, describe, expect, it } from "vitest";

import { createConfiguredTagFilter, createTagFilter } from "../tag-filter";

const attempt = (fn: () => unknown): TagExpressionError => {
  try {
    fn();
  } catch (error) {
    return error as TagExpressionError;
  }
  throw new Error("expected a throw");
};

describe("createTagFilter errors (AM1206)", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it("wraps a parser error in AM1206 and quotes the expression", () => {
    const error = attempt(() => createTagFilter("@a @b", "--tags"));
    expect(error).toBeInstanceOf(TagExpressionError);
    expect(error.code).toBe("AM1206");
    expect(error.exitCode).toBe(2);
    expect(error.message).toContain('AM1206: Invalid tag expression "@a @b" (from --tags)');
  });

  it.each(["@a and", "not"])("adds a dangling-operator hint for %s", (expression) => {
    const error = attempt(() => createTagFilter(expression, "--tags"));
    expect(error.message).toContain(`"${expression}"`);
    expect(error.message).toContain("missing an operand");
  });

  it("names AUTOMETA_TAGS when the environment supplied the expression", () => {
    delete process.env.CUCUMBER_FILTER_TAGS;
    process.env.AUTOMETA_TAGS = "(@a or @b";
    expect(attempt(() => createTagFilter("(@a or @b")).message).toContain("(from AUTOMETA_TAGS)");
  });

  it("names CUCUMBER_FILTER_TAGS when that variable supplied it", () => {
    delete process.env.AUTOMETA_TAGS;
    process.env.CUCUMBER_FILTER_TAGS = "@a @b";
    expect(attempt(() => createTagFilter("@a @b")).message).toContain("(from CUCUMBER_FILTER_TAGS)");
  });

  it("falls back to the config when no variable matches", () => {
    delete process.env.AUTOMETA_TAGS;
    delete process.env.CUCUMBER_FILTER_TAGS;
    expect(attempt(() => createTagFilter("@a @b")).message).toContain("(from test.tagFilter in the config)");
  });

  it("still filters a valid expression", () => {
    expect(createTagFilter("@a and not @b").evaluate(["@a"])).toBe(true);
    expect(createTagFilter("@a and not @b").evaluate(["@a", "@b"])).toBe(false);
  });
});

describe("createConfiguredTagFilter", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it("keeps what the selection keeps, less what the exclusion names", () => {
    const filter = createConfiguredTagFilter({ tagFilter: "@smoke", exclude: "@wip" });
    expect(filter.evaluate(["@smoke"])).toBe(true);
    expect(filter.evaluate(["@smoke", "@wip"])).toBe(false);
    expect(filter.evaluate(["@other"])).toBe(false);
  });

  it("takes an exclusion with brackets and an or without it taking the selection with it", () => {
    const filter = createConfiguredTagFilter({ tagFilter: "@a or @b", exclude: "@wip or @flaky" });
    expect(filter.evaluate(["@a"])).toBe(true);
    expect(filter.evaluate(["@b", "@flaky"])).toBe(false);
    expect(filter.evaluate(["@a", "@wip"])).toBe(false);
  });

  it("is only the exclusion when nothing selects", () => {
    const filter = createConfiguredTagFilter({ exclude: "@wip" });
    expect(filter.evaluate([])).toBe(true);
    expect(filter.evaluate(["@wip"])).toBe(false);
  });

  it("is the selection alone when nothing is excluded, and everything when there is neither", () => {
    expect(createConfiguredTagFilter({ tagFilter: "@smoke" }).evaluate(["@other"])).toBe(false);
    expect(createConfiguredTagFilter(undefined).evaluate(["@anything"])).toBe(true);
    expect(createConfiguredTagFilter({}).evaluate([])).toBe(true);
  });

  it("names test.exclude when the exclusion does not parse", () => {
    const error = attempt(() => createConfiguredTagFilter({ tagFilter: "@smoke", exclude: "@a @b" }));
    expect(error.code).toBe("AM1206");
    expect(error.message).toContain('Invalid tag expression "@a @b" (from test.exclude in the config)');
  });

  it("names the variable, not the combined text, when the selection does not parse", () => {
    delete process.env.CUCUMBER_FILTER_TAGS;
    process.env.AUTOMETA_TAGS = "(@a or @b";
    const error = attempt(() => createConfiguredTagFilter({ tagFilter: "(@a or @b", exclude: "@wip" }));
    expect(error.message).toContain('Invalid tag expression "(@a or @b" (from AUTOMETA_TAGS)');
  });
});
