import { DiagnosticError, isDiagnosticError } from "@autometa/errors";
import { describe, expect, it } from "vitest";

import { createTagMatcher } from "../pure/tags";
import { TagExpressionError, describeTagExpressionSource } from "../pure/tag-expression-error";

describe("createTagMatcher (AM1206)", () => {
  it("throws a coded error that quotes the expression and names the source", () => {
    expect(() => createTagMatcher("@a @b", "--tags")).toThrow(TagExpressionError);
    expect(() => createTagMatcher("@a @b", "--tags")).toThrow(
      /^AM1206: Invalid tag expression "@a @b" \(from --tags\)/u
    );
  });

  it("is a DiagnosticError: the code is in the message, and `detail` is the text without it", () => {
    try {
      createTagMatcher("@a @b", "--tags");
      throw new Error("expected a throw");
    } catch (error) {
      expect(error).toBeInstanceOf(DiagnosticError);
      expect(isDiagnosticError(error)).toBe(true);
      const { code, detail, message, name } = error as TagExpressionError;
      expect(code).toBe("AM1206");
      expect(name).toBe("TagExpressionError");
      expect(message).toBe(`AM1206: ${detail}`);
      expect(detail).toMatch(/^Invalid tag expression "@a @b" \(from --tags\)/u);
    }
  });

  it("explains an empty stack", () => {
    expect(() => createTagMatcher("@a and")).toThrow(/missing an operand/u);
    expect(() => createTagMatcher("not")).toThrow(/missing an operand/u);
  });

  it("keeps the parser's error as the cause and carries exit code 2", () => {
    try {
      createTagMatcher("(@a or @b");
      throw new Error("expected a throw");
    } catch (error) {
      expect((error as TagExpressionError).exitCode).toBe(2);
      expect((error as TagExpressionError).cause).toBeInstanceOf(Error);
    }
  });

  it("does not take long on adversarial text", () => {
    const start = Date.now();
    try {
      createTagMatcher(`${"because of a".repeat(5000)} (`);
    } catch {
      /* expected */
    }
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it("matches a valid expression", () => {
    expect(createTagMatcher("@a or @b")(["@b"])).toBe(true);
  });
});

describe("describeTagExpressionSource", () => {
  it("prefers --tags, then AUTOMETA_TAGS, then CUCUMBER_FILTER_TAGS, then the config", () => {
    const env = { AUTOMETA_TAGS: "@x", CUCUMBER_FILTER_TAGS: "@y" };
    expect(describeTagExpressionSource("@x", { explicit: "@x", env })).toBe("--tags");
    expect(describeTagExpressionSource("@x", { env })).toBe("AUTOMETA_TAGS");
    expect(describeTagExpressionSource("@y", { env })).toBe("CUCUMBER_FILTER_TAGS");
    expect(describeTagExpressionSource("@z", { env })).toBe("test.tagFilter in the config");
  });
});
