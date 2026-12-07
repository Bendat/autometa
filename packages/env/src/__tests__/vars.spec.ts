import { describe, expect, it } from "vitest";

import { defineEnv, deriveEnv, e, EMPTY_ENV, describeShape, loadEnvPool, resolveNodeEnv, envProblem } from "../index";

const resolve = (shape: Parameters<typeof defineEnv>[0], values: Record<string, string>) =>
  resolveNodeEnv(defineEnv(shape), loadEnvPool({ root: "/nowhere", environment: "default", processEnv: values, readFile: () => undefined }));

describe("the builders of e", () => {
  it("parse text into the type they declare", () => {
    const { values, invalid } = resolve(
      {
        URL_: e.url(), INT: e.int(), NUM: e.number(), PORT: e.port(), BOOL: e.bool(), MODE: e.enum(["local", "ci"]),
        TIMEOUT: e.duration(), LIST: e.list(e.int()), JSON_: e.json(),
      },
      { URL_: "http://localhost:3005", INT: "-4", NUM: "1.5", PORT: "8080", BOOL: "Yes", MODE: "ci", TIMEOUT: "1.5s", LIST: "1, 2,3,", JSON_: '{"a":1}' }
    );
    expect(invalid).toEqual([]);
    expect(values).toEqual({ URL_: "http://localhost:3005", INT: -4, NUM: 1.5, PORT: 8080, BOOL: true, MODE: "ci", TIMEOUT: 1500, LIST: [1, 2, 3], JSON_: { a: 1 } });
  });

  it("parse durations in every unit", () => {
    const { values } = resolve({ A: e.duration(), B: e.duration(), C: e.duration(), D: e.duration(), E: e.duration() }, { A: "500ms", B: "2m", C: "1h", D: "1d", E: "250" });
    expect(values).toEqual({ A: 500, B: 120_000, C: 3_600_000, D: 86_400_000, E: 250 });
  });

  it("report what was expected and where the value came from", () => {
    const { invalid } = resolve({ URL_: e.url(), PORT: e.port(), FLAG: e.bool(), N: e.int() }, { URL_: "localhost:3005", PORT: "70000", FLAG: "maybe", N: "1.5" });
    expect(invalid.map((problem) => problem.message)).toEqual([
      'URL_: expected a URL such as http://localhost:3005, got "localhost:3005" (from process)',
      'PORT: expected a port between 1 and 65535, got "70000" (from process)',
      "FLAG: expected true, false, 1, 0, yes or no, got \"maybe\" (from process)",
      'N: expected a whole number, got "1.5" (from process)',
    ]);
  });

  it("never print a secret's value in a message", () => {
    const { invalid } = resolve({ TOKEN: e.int().secret() }, { TOKEN: "not-a-number-12345" });
    expect(invalid[0]?.message).toBe("TOKEN: expected a whole number, got a value of 18 characters (from process)");
  });

  it("treat an empty value as not set", () => {
    const { missing, values } = resolve({ A: e.string(), B: e.string().default("b") }, { A: "  ", B: "" });
    expect(missing).toEqual(["A"]);
    expect(values).toEqual({ B: "b" });
  });

  it("take a Standard Schema for json and from, and refuse a value that is not one", () => {
    const positive = {
      "~standard": {
        version: 1 as const,
        validate: (value: unknown) => (typeof value === "number" && value > 0 ? { value } : { issues: [{ message: "must be positive" }] }),
      },
    };
    const { values, invalid } = resolve({ OK: e.json(positive), BAD: e.json(positive), COERCED: e.from({ "~standard": { version: 1 as const, validate: (v: unknown) => ({ value: Number(v) * 2 }) } }) }, { OK: "3", BAD: "-1", COERCED: "21" });
    expect(values).toEqual({ OK: 3, COERCED: 42 });
    expect(invalid.map((problem) => problem.message)).toEqual(["BAD: must be positive, got \"-1\" (from process)"]);
    expect(() => e.json({} as never)).toThrow(/AM2521/);
  });

  it("default: a string is parsed like a value from a file, anything else is used as it is, and a bad one is refused where it is written", () => {
    const { values } = resolve({ T: e.duration().default("30s"), N: e.int().default(7) }, {});
    expect(values).toEqual({ T: 30_000, N: 7 });
    expect(() => defineEnv({ BAD: e.int().default("x") })).toThrow(/AM2521 {2}env key BAD: the default "x" does not parse: expected a whole number/);
    expect(() => defineEnv({ SEATS: e.int().default(9).narrow((n): n is 9 => n < 5) })).toThrow(/does not satisfy the narrowing check/);
    // A secret's default is never quoted.
    expect(() => defineEnv({ K: e.int().secret().default("hunter22") })).toThrow(/env key K: the default does not parse/);
  });

  it("optional keys with no value are absent, and narrow adds a check", () => {
    const { values, missing, invalid } = resolve({ A: e.string().optional(), M: e.string().narrow((v): v is "x" => v === "x") }, { M: "y" });
    expect(values).toEqual({});
    expect(missing).toEqual([]);
    expect(invalid[0]?.message).toContain("narrowing check");
  });

  it("lists check each item against the narrowing guards of its item, and name the index of the one that fails", () => {
    const safe = e.string().narrow((value): value is "safe" => value === "safe");
    const ok = resolve({ MODES: e.list(safe) }, { MODES: "safe, safe" });
    expect(ok.invalid).toEqual([]);
    expect(ok.values).toEqual({ MODES: ["safe", "safe"] });
    const { values, invalid } = resolve({ MODES: e.list(safe) }, { MODES: "safe,unsafe" });
    expect(values).toEqual({});
    expect(invalid.map((problem) => problem.message)).toEqual([
      'MODES: expected every item to satisfy its narrowing check, but the item at index 1 does not, got "safe,unsafe" (from process)',
    ]);
    expect(resolve({ MODES: e.list(safe) }, { MODES: "unsafe" }).invalid[0]?.key).toBe("MODES");
  });

  it("lists apply every guard of the item, with the separator the list chose, and say nothing of the value of a secret", () => {
    const small = e.int().narrow((n): n is number => n > 0).narrow((n): n is number => n < 10);
    expect(resolve({ SIZES: e.list(small, { sep: ";" }) }, { SIZES: "1;9" }).values).toEqual({ SIZES: [1, 9] });
    expect(resolve({ SIZES: e.list(small, { sep: ";" }) }, { SIZES: "1;10" }).invalid[0]?.message).toContain("the item at index 1 does not");
    const secret = resolve({ KEYS: e.list(e.string().narrow((v): v is "abcdefgh" => v === "abcdefgh")).secret() }, { KEYS: "abcdefgh,private-key-9" });
    expect(secret.invalid[0]?.message).toBe("KEYS: expected every item to satisfy its narrowing check, but the item at index 1 does not, got a value of 22 characters (from process)");
  });

  it("lists refuse a default that is text with an item that fails its guard, where it is written", () => {
    const safe = e.string().narrow((value): value is "safe" => value === "safe");
    expect(() => defineEnv({ MODES: e.list(safe).default("safe,unsafe" as never) })).toThrow(/item at index 1 does not/);
  });

  it("required() drops a default and optional()+secret flags show in the shape", () => {
    const schema = defineEnv({ A: e.string().default("a"), B: e.string().secret().optional() });
    const child = schema.extend((parent) => ({ A: parent.A.required() }));
    expect(describeShape(schema as never)).toEqual({ A: { required: false, secret: false, hasDefault: true }, B: { required: false, secret: true, hasDefault: false } });
    expect(describeShape(child as never).A).toEqual({ required: true, secret: false, hasDefault: false });
  });
});

describe("inheritance at run time", () => {
  const root = defineEnv({ API: e.string().default("v1"), KEY: e.string().secret().optional() });

  it("adds keys and refines inherited ones through the parent handle", () => {
    const child = root.extend((parent) => ({ KEY: parent.KEY.required(), URL_: e.url().default("http://x.test") }));
    expect(Object.keys(child.shape)).toEqual(["API", "KEY", "URL_"]);
  });

  it("refuses to redefine an inherited key, to reuse a handle under another key, and a value that is no variable", () => {
    expect(() => root.extend(() => ({ API: e.int() }) as never)).toThrow(/AM2521.*API is inherited: refine it with parent.API.required\(\)/);
    expect(() => root.extend((parent) => ({ OTHER: parent.KEY.required() }) as never)).toThrow(/uses the refinement of the inherited key "KEY"/);
    expect(() => root.extend((parent) => ({ KEY: parent.API.required() }) as never)).toThrow(/refines "API", not "KEY"/);
    expect(() => root.extend(() => ({ X: "text" }) as never)).toThrow(/X is not a variable/);
    expect(() => defineEnv({ X: 3 } as never)).toThrow(/AM2521/);
  });

  it("deriveEnv: inherits with no declaration, extends a function, takes a schema extended from the parent, and refuses another", () => {
    expect(deriveEnv(undefined, root, "g")).toEqual({ schema: root, own: [] });
    expect(deriveEnv(() => ({ B: e.int() }), root, "g").own).toEqual(["B"]);
    const child = root.extend((parent) => ({ KEY: parent.KEY.required() }));
    expect(deriveEnv(child, root, "g").own).toEqual(["KEY"]);
    expect(() => deriveEnv(defineEnv({ Z: e.string() }), root, "g")).toThrow(/was not extended from its parent's schema/);
    expect(deriveEnv(defineEnv({ Z: e.string() }), EMPTY_ENV, "root").own).toEqual(["Z"]);
    expect(() => deriveEnv(42, root, "g")).toThrow(/must be a schema/);
  });
});

describe("the report of a node that cannot be resolved", () => {
  it("names every missing key and every bad value at once, and no value of a secret", () => {
    const schema = defineEnv({ A: e.string(), B: e.int(), C: e.url().secret() });
    const pool = loadEnvPool({ root: "/x", environment: "staging", processEnv: { B: "x", C: "zzzzzzzz" }, readFile: () => undefined });
    const text = envProblem("api/orders", resolveNodeEnv(schema, pool), pool).message;
    expect(text).toContain('The env of "api/orders" could not be resolved for the profile "staging"');
    expect(text).toContain("missing: A (no value in the process environment, and no default)");
    expect(text).toContain('invalid: B: expected a whole number, got "x" (from process)');
    expect(text).toContain("invalid: C: expected a URL such as http://localhost:3005, got a value of 8 characters (from process)");
    expect(text).not.toContain("zzzzzzzz");
  });
});
