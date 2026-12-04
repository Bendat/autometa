import { describe, expect, it } from "vitest";

import { ensure, is } from "../index";
import { failureOf, plain } from "./helpers/failure";

describe("toContain with ignoreCase", () => {
  it("compares strings without regard to case", () => {
    ensure("Hello World").toContain("hello", { ignoreCase: true });
    ensure("Hello World").toContain("WORLD", { ignoreCase: true });
  });

  it("stays case-sensitive by default and when ignoreCase is false", () => {
    expect(() => ensure("Hello").toContain("hello")).toThrow();
    expect(() => ensure("Hello").toContain("hello", { ignoreCase: false })).toThrow();
  });

  it("says that case was ignored, and works with .not", () => {
    expect(plain(failureOf(() => ensure("Hello").toContain("XYZ", { ignoreCase: true })).message)).toContain(
      "Expected value to contain the item, ignoring case"
    );
    ensure("Hello").not.toContain("xyz", { ignoreCase: true });
    expect(plain(failureOf(() => ensure("Hello").not.toContain("ELL", { ignoreCase: true })).message)).toContain(
      "not to contain the item, ignoring case"
    );
  });

  it("applies to strings only, and leaves array containment as it was", () => {
    ensure(["a", "b"]).toContain("a");
    expect(() => ensure(["A"]).toContain("a", { ignoreCase: true })).toThrow("`ignoreCase` applies to strings only");
  });
});

describe("toStartWith and toEndWith", () => {
  it("pass for a matching prefix or suffix", () => {
    ensure("hello world").toStartWith("hello");
    ensure("hello world").toEndWith("world");
    ensure("hello").toStartWith("");
  });

  it("show what the string does start or end with", () => {
    const start = plain(failureOf(() => ensure("hello world").toStartWith("world")).message);
    expect(start).toContain("Expected string to start with the prefix");
    expect(start).toContain('It starts with "hello".');
    const end = plain(failureOf(() => ensure("hello world").toEndWith("hello")).message);
    expect(end).toContain('It ends with "world".');
  });

  it("work with .not", () => {
    ensure("hello").not.toStartWith("x");
    ensure("hello").not.toEndWith("x");
    expect(() => ensure("hello").not.toStartWith("he")).toThrow("not to start with the prefix");
    expect(() => ensure("hello").not.toEndWith("lo")).toThrow("not to end with the suffix");
  });

  it("fail for a subject that is not a string, with or without .not", () => {
    expect(() => ensure(5 as unknown).toStartWith("5")).toThrow("Expected value to be a string");
    expect(() => ensure(undefined as unknown).not.toEndWith("x")).toThrow("Expected value to be a string");
    expect(() => ensure("a").toStartWith(1 as never)).toThrow("Expected the prefix to be a string");
  });
});

describe("toEqualIgnoringCase", () => {
  it("passes when the strings differ only in case", () => {
    ensure("Hello").toEqualIgnoringCase("hELLO");
  });

  it("fails otherwise, and works with .not", () => {
    expect(plain(failureOf(() => ensure("Hello").toEqualIgnoringCase("World")).message)).toContain(
      "Expected strings to be equal, ignoring case"
    );
    ensure("Hello").not.toEqualIgnoringCase("World");
    expect(() => ensure("Hello").not.toEqualIgnoringCase("HELLO")).toThrow("but they are equal");
  });
});

describe("toEqualIgnoringWhitespace", () => {
  it("treats each run of whitespace as one space and ignores the ends", () => {
    ensure("a  b\n\tc ").toEqualIgnoringWhitespace(" a b c");
  });

  it("does not make 'ab' equal to 'a b', and shows both as compared", () => {
    const message = plain(failureOf(() => ensure("a  b").toEqualIgnoringWhitespace("ab")).message);
    expect(message).toContain("each run of whitespace counts as one space");
    expect(message).toContain('expected: "ab"');
    expect(message).toContain('received: "a b"');
  });

  it("works with .not", () => {
    ensure("a b").not.toEqualIgnoringWhitespace("ab");
    expect(() => ensure("a  b").not.toEqualIgnoringWhitespace("a b")).toThrow("but they are equal");
  });
});

describe("toMatchLines", () => {
  const output = "Starting\nListening on 8080\nReady\n";

  it("matches exact lines, RegExps and matcher values, ignoring one trailing line break", () => {
    ensure(output).toMatchLines(["Starting", /^Listening on \d+$/, is.stringContaining("Rea")]);
    ensure("a\r\nb").toMatchLines(["a", "b"]);
    ensure("").toMatchLines([]);
  });

  it("names each line that differs, by number", () => {
    const message = plain(
      failureOf(() => ensure(output).toMatchLines(["Starting", /^Stopped/, "Ready", "Done"])).message
    );
    expect(message).toContain("expected 4 lines, received 3 lines, and 2 differ.");
    expect(message).toContain("line 2\n    - expected: /^Stopped/\n    + received: \"Listening on 8080\"");
    expect(message).toContain("line 4\n    - expected: \"Done\"\n    + received: (no line)");
    expect(message).not.toContain("line 1");
  });

  it("reports an extra line", () => {
    const message = plain(failureOf(() => ensure("a\nb").toMatchLines(["a"])).message);
    expect(message).toContain("line 2\n    - expected: (no line)\n    + received: \"b\"");
  });

  it("works with .not", () => {
    ensure("a\nb").not.toMatchLines(["a", "c"]);
    expect(() => ensure("a\nb").not.toMatchLines(["a", "b"])).toThrow("not to match these 2 lines");
  });

  it("rejects a line that is not text, a pattern or a matcher value", () => {
    expect(() => ensure("a").toMatchLines([1 as never])).toThrow("Expected line 1 to be a string, a RegExp or a matcher value");
  });
});

describe("format matchers", () => {
  it("toBeJSON accepts any JSON text and shows the parser's message otherwise", () => {
    ensure('{"a":[1,2]}').toBeJSON();
    ensure("null").toBeJSON();
    const message = plain(failureOf(() => ensure("{oops").toBeJSON()).message);
    expect(message).toContain("Expected string to be valid JSON");
    expect(message).toContain("It does not parse:");
    ensure("{oops").not.toBeJSON();
  });

  it("toBeUUID accepts RFC 9562 UUIDs in any case, and the nil UUID", () => {
    ensure("123e4567-e89b-42d3-a456-426614174000").toBeUUID();
    ensure("123E4567-E89B-12D3-A456-426614174000").toBeUUID();
    ensure("00000000-0000-0000-0000-000000000000").toBeUUID();
  });

  it("toBeUUID says whether the layout or the version is wrong", () => {
    expect(plain(failureOf(() => ensure("1234").toBeUUID()).message)).toContain(
      "It has 4 characters and is not laid out as 8-4-4-4-12 hex digits."
    );
    expect(
      plain(failureOf(() => ensure("11111111-1111-1111-1111-111111111111").toBeUUID()).message)
    ).toContain("It has the UUID layout, but its version or variant digit is not valid.");
    ensure("1234").not.toBeUUID();
  });

  it("toBeEmail accepts addresses with a dotted domain", () => {
    ensure("ada@example.com").toBeEmail();
    ensure("ada.lovelace+tag@mail.example.co.uk").toBeEmail();
  });

  it("toBeEmail says what is wrong", () => {
    const why = (text: string) => plain(failureOf(() => ensure(text).toBeEmail()).message);
    expect(why("ada.example.com")).toContain("It has no @.");
    expect(why("a@b@c.com")).toContain("It has more than one @.");
    expect(why("@example.com")).toContain("Nothing comes before the @.");
    expect(why("ada@example")).toContain("The domain has no dot.");
    expect(why("a da@example.com")).toContain("It has a character that is not allowed.");
    ensure("nope").not.toBeEmail();
  });

  it("toBeURL accepts absolute URLs with a host, and file URLs", () => {
    ensure("https://example.com/a?b=1#c").toBeURL();
    ensure("http://localhost:3000").toBeURL();
    ensure("file:///tmp/x").toBeURL();
  });

  it("toBeURL says what is wrong", () => {
    expect(plain(failureOf(() => ensure("example.com/a").toBeURL()).message)).toContain(
      "It has no scheme (such as https:), so it is not absolute."
    );
    expect(plain(failureOf(() => ensure("mailto:ada@example.com").toBeURL()).message)).toContain("It has no host.");
    ensure("example.com").not.toBeURL();
    expect(() => ensure("https://example.com").not.toBeURL()).toThrow("not to be an absolute URL");
  });

  it("fail for a subject that is not a string, with or without .not", () => {
    expect(() => ensure({} as unknown).toBeJSON()).toThrow("Expected value to be a string");
    expect(() => ensure(null as unknown).not.toBeUUID()).toThrow("Expected value to be a string");
  });
});
