import { inspect } from "node:util";

import { afterEach, describe, expect, it } from "vitest";

/* eslint-disable @typescript-eslint/no-explicit-any */

import { clearSecrets, redact, redactBytes, redactError, registerSecrets } from "../index";
import { leaksOf } from "./reachable";

const SECRET = "hunter2-hunter2";

const leaks = (value: unknown): string[] => leaksOf(value, SECRET);

afterEach(() => clearSecrets());

describe("redactError on the shapes an error can take", () => {
  it("masks a thrown string, and leaves anything that is not an error alone", () => {
    registerSecrets({ TOKEN: SECRET });
    expect(redactError(`bad ${SECRET}`)).toBe("bad ‹TOKEN›");
    expect(redactError(42)).toBe(42);
    expect(redactError(null)).toBeNull();
    const plain = { code: 1 };
    expect(redactError(plain)).toBe(plain);
  });

  it("leaves an error as it was when no secret is registered", () => {
    const error = new Error(`bad ${SECRET}`);
    expect(redactError(error)).toBe(error);
    expect(error.message).toContain(SECRET);
  });

  it("masks actual and expected, in arrays, plain objects and nested values, and shares what did not change", () => {
    registerSecrets({ TOKEN: SECRET });
    const untouched = { fine: "ok", list: [1, 2] };
    const error = Object.assign(new Error("failed"), {
      actual: { header: `Bearer ${SECRET}`, nested: { deep: [`x ${SECRET}`] }, untouched },
      expected: [SECRET, "other"],
    });
    redactError(error);
    const actual = (error as unknown as { actual: { header: string; nested: { deep: string[] }; untouched: unknown } }).actual;
    expect(actual.header).toBe("Bearer ‹TOKEN›");
    expect(actual.nested.deep).toEqual(["x ‹TOKEN›"]);
    expect(actual.untouched).toBe(untouched);
    expect((error as unknown as { expected: string[] }).expected).toEqual(["‹TOKEN›", "other"]);
  });

  it("leaves a value that holds no secret as the same object, and copies a class instance that does, keeping its class", () => {
    registerSecrets({ TOKEN: SECRET });
    class Holder {
      constructor(readonly text: string) {}
    }
    const holding = new Holder(SECRET);
    const clean = new Holder("fine");
    const error = Object.assign(new Error("failed"), { actual: holding, expected: ["fine"], extra: clean });
    const expected = (error as unknown as { expected: string[] }).expected;
    redactError(error);
    const actual = (error as unknown as { actual: Holder }).actual;
    expect(actual).toBeInstanceOf(Holder);
    expect(actual.text).toBe("‹TOKEN›");
    // The value the test still holds is not changed.
    expect(holding.text).toBe(SECRET);
    expect((error as unknown as { expected: unknown }).expected).toBe(expected);
    expect((error as unknown as { extra: unknown }).extra).toBe(clean);
  });

  it("replaces a value it cannot copy (a URL, a stream) by its masked text when it holds a secret, and keeps it when it holds none", () => {
    registerSecrets({ TOKEN: SECRET });
    const withSecret = new URL(`https://user:${SECRET}@cafe.example/`);
    const without = new URL("https://cafe.example/");
    const error = Object.assign(new Error("failed"), { actual: withSecret, expected: without });
    redactError(error);
    expect(String((error as unknown as { actual: unknown }).actual)).toContain("‹TOKEN›");
    expect(String((error as unknown as { actual: unknown }).actual)).not.toContain(SECRET);
    expect((error as unknown as { expected: unknown }).expected).toBe(without);
  });

  it("stops at a depth no assertion value reaches", () => {
    registerSecrets({ TOKEN: SECRET });
    let deep: Record<string, unknown> = { leaf: SECRET };
    for (let level = 0; level < 8; level += 1) {
      deep = { inner: deep };
    }
    const error = Object.assign(new Error("failed"), { actual: deep });
    expect(() => redactError(error)).not.toThrow();
  });

  it("masks every entry of an aggregate, a string cause and a cause that is an error, and survives a cycle", () => {
    registerSecrets({ TOKEN: SECRET });
    const inner = new Error(`inner ${SECRET}`);
    const outer = Object.assign(new Error("outer"), { errors: [inner, "not an error"], failures: [new Error(`one ${SECRET}`)] });
    const loop = Object.assign(new Error("loop"), { cause: outer });
    (outer as unknown as { cause: unknown }).cause = loop;
    redactError(loop);
    expect(inner.message).toBe("inner ‹TOKEN›");
    expect((outer as unknown as { failures: Error[] }).failures[0]?.message).toBe("one ‹TOKEN›");

    const stringCause = Object.assign(new Error("with string cause"), { cause: `text ${SECRET}` });
    redactError(stringCause);
    expect((stringCause as unknown as { cause: string }).cause).toBe("text ‹TOKEN›");
  });

  it("masks a frozen error in a copy that has its prototype, name and code, and leaves the frozen one as it was", () => {
    registerSecrets({ TOKEN: SECRET });
    class Frozen extends RangeError {
      readonly code = "AM9000";
    }
    const frozen = Object.freeze(new Frozen(`frozen ${SECRET}`));
    const masked = redactError(frozen) as Frozen;
    expect(masked).not.toBe(frozen);
    expect(masked).toBeInstanceOf(Frozen);
    expect(masked.name).toBe("RangeError");
    expect(masked.code).toBe("AM9000");
    expect(masked.message).toBe("frozen ‹TOKEN›");
    expect(masked.stack).not.toContain(SECRET);
    expect(masked.stack).toContain("‹TOKEN›");
  });

  it("keeps the same error, and the same cause, when it can be written to", () => {
    registerSecrets({ TOKEN: SECRET });
    const cause = new Error(`inner ${SECRET}`);
    const error = Object.assign(new Error(`outer ${SECRET}`), { cause });
    expect(redactError(error)).toBe(error);
    expect(error.cause).toBe(cause);
    expect(cause.message).toBe("inner ‹TOKEN›");
  });

  it("does not mask a mask again, and leaves text without a secret exactly as it was", () => {
    registerSecrets({ TOKEN: SECRET });
    const error = new Error("already ‹TOKEN› and plain text");
    redactError(error);
    redactError(error);
    expect(error.message).toBe("already ‹TOKEN› and plain text");
    expect(redactError("‹TOKEN›")).toBe("‹TOKEN›");
  });

  it("walks a cycle through plain objects, a Map and an array once, and copies nothing that still points at the original", () => {
    registerSecrets({ TOKEN: SECRET });
    const loop: Record<string, unknown> = { text: SECRET };
    loop["self"] = loop;
    const map = new Map<string, unknown>([["k", SECRET]]);
    map.set("map", map);
    const list: unknown[] = [SECRET];
    list.push(list);
    const error = Object.assign(new Error("cyclic"), { actual: loop, expected: map, extra: list });
    expect(() => redactError(error)).not.toThrow();
    for (const field of ["actual", "expected", "extra"] as const) {
      const text = inspect((error as unknown as Record<string, unknown>)[field], { depth: 6 });
      expect(text).not.toContain(SECRET);
    }
  });

  it("masks every field an error has, whatever it is called, and the lists in them", () => {
    registerSecrets({ TOKEN: SECRET });
    const error = Object.assign(new Error("failed"), {
      label: `token ${SECRET}`,
      unawaited: [{ matcher: "rejects.toThrow", failure: `Expected ${SECRET}` }],
      config: { headers: { authorization: `Bearer ${SECRET}` }, timeout: 10 },
      bytes: Buffer.from(`pin=${SECRET}`),
    }) as Error & Record<string, any>;
    redactError(error);
    expect(error.label).toBe("token ‹TOKEN›");
    expect(error.unawaited).toEqual([{ matcher: "rejects.toThrow", failure: "Expected ‹TOKEN›" }]);
    expect(error.config).toEqual({ headers: { authorization: "Bearer ‹TOKEN›" }, timeout: 10 });
    expect(Buffer.isBuffer(error.bytes)).toBe(true);
    expect(error.bytes.toString()).toBe("pin=‹TOKEN›");
  });

  it("does not mask the name or the code of an error, so its class and its AM code survive", () => {
    registerSecrets({ CODE: "AM5001" });
    const error = Object.assign(new Error("AM5001: something"), { code: "AM5001" });
    redactError(error);
    expect(error.message).toBe("‹CODE›: something");
    expect((error as unknown as { code: string }).code).toBe("AM5001");
    expect(error.name).toBe("Error");
  });

  it("does not hold a long chain of causes against the stack, and does not throw on an error that cannot be read", () => {
    registerSecrets({ TOKEN: SECRET });
    let chain = new Error(`leaf ${SECRET}`);
    for (let level = 0; level < 5000; level += 1) {
      chain = Object.assign(new Error(`level ${level}`), { cause: chain });
    }
    expect(() => redactError(chain)).not.toThrow();
    let link: unknown = chain;
    let seen = 0;
    while (link instanceof Error) {
      expect(link.message).not.toContain(SECRET);
      link = (link as { cause?: unknown }).cause;
      seen += 1;
    }
    // Past the depth the walk goes to, what is left is a note, not the errors of a chain nobody checked.
    expect(link).toBe("[nested too deeply to be checked for secrets]");
    expect(seen).toBeLessThan(5000);
    const hostile = new Proxy(new Error("proxy"), {
      ownKeys: () => {
        throw new Error("no keys for you");
      },
    });
    const stand = redactError(hostile) as Error;
    expect(stand).toBeInstanceOf(Error);
    expect(stand.message).toContain("withheld");
  });

  it("masks the reason of a pending scenario, and an error from another realm that has only the shape", () => {
    registerSecrets({ TOKEN: SECRET });
    const foreign = { name: "Error", message: `foreign ${SECRET}`, reason: `why ${SECRET}` };
    redactError(foreign);
    expect(foreign.message).toBe("foreign ‹TOKEN›");
    expect(foreign.reason).toBe("why ‹TOKEN›");
  });
});

describe("registerSecrets", () => {
  it("takes a list of texts for a key, skips what is too short or not text, and masks each form", () => {
    registerSecrets({ KEY: [SECRET, "short", 5 as unknown as string, `  ${SECRET}  `] });
    expect(redact(`a ${SECRET} b`)).toBe("a ‹KEY› b");
    expect(redact(`a ${encodeURIComponent("pass word 123")} b`)).not.toContain("‹KEY›");
    expect(redact(`a ${Buffer.from(SECRET).toString("base64")} b`)).toBe("a ‹KEY› b");
    expect(redact("short")).toBe("short");
  });

  it("masks the form a query string holds: a space as +, and the characters encodeURIComponent leaves alone", () => {
    const secret = "pa!ss~word(1)'x y*z";
    registerSecrets({ QUERY_KEY: secret });
    // What URLSearchParams writes, what encodeURIComponent writes, and a strict encoder's.
    expect(redact(`?token=${new URLSearchParams({ token: secret }).toString().slice(6)}`)).toBe("?token=‹QUERY_KEY›");
    expect(redact(`?token=${encodeURIComponent(secret)}`)).toBe("?token=‹QUERY_KEY›");
    expect(redact("?token=pa%21ss%7Eword%281%29%27x%20y%2Az")).toBe("?token=‹QUERY_KEY›");
  });

  it("masks a value that holds JSON-escaped characters", () => {
    registerSecrets({ KEY: 'pa"ss\nword-1' });
    expect(redact(JSON.stringify({ v: 'pa"ss\nword-1' }))).toBe(`{"v":"‹KEY›"}`);
  });
});

describe("redactBytes", () => {
  const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

  it("masks a secret in bytes that are text, and returns bytes", () => {
    registerSecrets({ TOKEN: SECRET });
    const masked = redactBytes(bytesOf(`pin=${SECRET}`));
    expect(masked).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(masked)).toBe("pin=‹TOKEN›");
  });

  it("masks the forms the redactor knows, such as base64 text inside the bytes", () => {
    registerSecrets({ TOKEN: SECRET });
    const inBase64 = Buffer.from(SECRET).toString("base64");
    expect(new TextDecoder().decode(redactBytes(bytesOf(`token: ${inBase64}`)))).toBe("token: ‹TOKEN›");
  });

  it("returns the same array for bytes without a secret, bytes that are not text, and when nothing is registered", () => {
    const plain = bytesOf("nothing here");
    const image = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]);
    const unregistered = bytesOf(`pin=${SECRET}`);
    expect(redactBytes(unregistered)).toBe(unregistered);
    registerSecrets({ TOKEN: SECRET });
    expect(redactBytes(plain)).toBe(plain);
    expect(redactBytes(image)).toBe(image);
    expect(redactBytes(new Uint8Array())).toEqual(new Uint8Array());
  });

  /** Bytes from parts: a string is its UTF-8 bytes, a list of numbers is itself. */
  const join = (...parts: ReadonlyArray<ArrayLike<number> | string>): Uint8Array =>
    Uint8Array.from(parts.flatMap((part) => (typeof part === "string" ? [...bytesOf(part)] : [...Array.from(part)])));
  const latin1 = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));
  const textOfBytes = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
  const has = (bytes: Uint8Array, text: string): boolean => Buffer.from(bytes).toString("latin1").includes(Buffer.from(text).toString("latin1"));

  it("masks an ASCII secret in bytes that are not valid UTF-8, and leaves the other bytes as they were", () => {
    registerSecrets({ TOKEN: SECRET });
    expect(redactBytes(join(latin1("café "), SECRET))).toEqual(join(latin1("café "), "‹TOKEN›"));
    const png = join([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00], `tEXtComment\0${SECRET}`, [0xff, 0x01]);
    const masked = redactBytes(png);
    expect(has(masked, SECRET)).toBe(false);
    expect(masked).toEqual(join([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00], "tEXtComment\0‹TOKEN›", [0xff, 0x01]));
  });

  it("masks a secret in the other forms the redactor covers, in bytes that are not text", () => {
    registerSecrets({ TOKEN: SECRET });
    const inBase64 = Buffer.from(SECRET).toString("base64");
    const masked = redactBytes(join([0xff, 0xfe], `t=${inBase64}&u=${encodeURIComponent(`${SECRET} x`)}`));
    expect(has(masked, inBase64) || has(masked, SECRET)).toBe(false);
    expect(masked).toEqual(join([0xff, 0xfe], "t=‹TOKEN›&u=‹TOKEN›%20x"));
  });

  it("masks a secret that is not ASCII, as its UTF-8 bytes, in bytes that are not valid UTF-8", () => {
    registerSecrets({ TOKEN: "pässwörd-secret" });
    const masked = redactBytes(join([0xff], "x pässwörd-secret y"));
    expect(masked).toEqual(join([0xff], "x ‹TOKEN› y"));
  });

  it("keeps a UTF-8 byte order mark, whether or not the bytes hold a secret", () => {
    registerSecrets({ TOKEN: SECRET });
    const bom = [0xef, 0xbb, 0xbf];
    expect(redactBytes(join(bom, `pin=${SECRET}`))).toEqual(join(bom, "pin=‹TOKEN›"));
    const without = join(bom, "pin=none");
    expect(redactBytes(without)).toBe(without);
    expect(textOfBytes(redactBytes(join(`a ${SECRET}`)))).toBe("a ‹TOKEN›");
  });
});

describe("redactError on accessors", () => {
  const withGetter = <T extends object>(target: T, key: string, get: () => unknown, extra: PropertyDescriptor = {}): T =>
    Object.defineProperty(target, key, { get, configurable: true, enumerable: false, ...extra });

  it("masks a message that is a getter on the error itself, and keeps the error", () => {
    registerSecrets({ TOKEN: SECRET });
    const error = withGetter(new RangeError("placeholder"), "message", () => `rejected ${SECRET}`);
    const masked = redactError(error) as Error;
    expect(masked).toBe(error);
    expect(masked.message).toBe("rejected ‹TOKEN›");
    expect(masked.name).toBe("RangeError");
    expect(leaks(masked)).toEqual([]);
  });

  it("masks a message, a stack and a cause that come from getters, as the class of a user defines them", () => {
    registerSecrets({ TOKEN: SECRET });
    class TillError extends Error {
      readonly code = "AM9002";
      override get message(): string {
        return `till said ${SECRET}`;
      }
      get cause(): unknown {
        return new Error(`inner ${SECRET}`);
      }
    }
    // No message argument: the constructor then defines no field of its own, and the class getter is what a reporter reads.
    const error = new TillError();
    const masked = redactError(error) as TillError;
    expect(masked).toBe(error);
    expect(masked).toBeInstanceOf(TillError);
    expect(masked.code).toBe("AM9002");
    expect(masked.message).toBe("till said ‹TOKEN›");
    expect(leaks(masked)).toEqual([]);
  });

  it("masks an own getter that is enumerable (a serializer calls it), and leaves one that is not a reporting field alone", () => {
    registerSecrets({ TOKEN: SECRET });
    let called = 0;
    const error = Object.assign(new Error("plain"), {});
    withGetter(error, "visible", () => `Bearer ${SECRET}`, { enumerable: true });
    withGetter(error, "hidden", () => {
      called += 1;
      return SECRET;
    });
    redactError(error);
    expect((error as unknown as { visible: string }).visible).toBe("Bearer ‹TOKEN›");
    expect(called).toBe(0);
  });

  it("leaves a getter that returns no secret as a getter", () => {
    registerSecrets({ TOKEN: SECRET });
    const error = withGetter(new Error("plain"), "message", () => "nothing to hide");
    redactError(error);
    expect(Object.getOwnPropertyDescriptor(error, "message")?.get).toBeTypeOf("function");
  });

  it("returns a copy, with the prototype, name and code, when the getter cannot be redefined", () => {
    registerSecrets({ TOKEN: SECRET });
    class Fixed extends TypeError {
      readonly code = "AM9003";
    }
    const error = withGetter(new Fixed("placeholder"), "message", () => `fixed ${SECRET}`, { configurable: false });
    const masked = redactError(error) as Fixed;
    expect(masked).not.toBe(error);
    expect(masked).toBeInstanceOf(Fixed);
    expect(masked.name).toBe("TypeError");
    expect(masked.code).toBe("AM9003");
    expect(masked.message).toBe("fixed ‹TOKEN›");
    expect(leaks(masked)).toEqual([]);
  });

  it("returns a copy for a frozen error whose message is a getter, and for a non-extensible one whose getter is inherited", () => {
    registerSecrets({ TOKEN: SECRET });
    const frozen = Object.freeze(withGetter(new Error("placeholder"), "message", () => `frozen ${SECRET}`));
    const maskedFrozen = redactError(frozen) as Error;
    expect(maskedFrozen).not.toBe(frozen);
    expect(maskedFrozen.message).toBe("frozen ‹TOKEN›");
    expect(leaks(maskedFrozen)).toEqual([]);

    class Inherited extends Error {
      override get message(): string {
        return `inherited ${SECRET}`;
      }
    }
    const sealed = Object.preventExtensions(new Inherited());
    const maskedSealed = redactError(sealed) as Inherited;
    expect(maskedSealed).not.toBe(sealed);
    expect(maskedSealed).toBeInstanceOf(Inherited);
    expect(maskedSealed.message).toBe("inherited ‹TOKEN›");
    expect(leaks(maskedSealed)).toEqual([]);
  });

  it("does not throw out of redactError when a getter throws, and still masks the rest of the error", () => {
    registerSecrets({ TOKEN: SECRET });
    const error = Object.assign(new Error(`text ${SECRET}`), { label: `label ${SECRET}` });
    withGetter(error, "cause", () => {
      throw new Error("no cause for you");
    });
    withGetter(error, "visible", () => {
      throw new Error("no value for you");
    }, { enumerable: true });
    let masked: unknown;
    expect(() => (masked = redactError(error))).not.toThrow();
    expect(masked).toBe(error);
    expect(leaks(masked)).toEqual([]);
    expect((error as unknown as { label: string }).label).toBe("label ‹TOKEN›");
  });

  it("masks a field keyed by a symbol", () => {
    registerSecrets({ TOKEN: SECRET });
    const key = Symbol("detail");
    const error = Object.assign(new Error("plain"), { [key]: { header: `Bearer ${SECRET}` } });
    redactError(error);
    expect(leaks(error)).toEqual([]);
    expect((error as unknown as Record<symbol, { header: string }>)[key]?.header).toBe("Bearer ‹TOKEN›");
  });
});

describe("redactError on a cyclic value whose secret is out of the inspect limits", () => {
  const entries = (count: number): string[] => Array.from({ length: count }, (_, at) => `entry ${at}`);

  it("masks an array of 201 harmless entries, then the secret, then the array itself", () => {
    registerSecrets({ TOKEN: SECRET });
    const actual: unknown[] = [...entries(201), SECRET];
    actual.push(actual);
    const error = Object.assign(new Error("failed"), { actual });
    redactError(error);
    const masked = (error as unknown as { actual: unknown[] }).actual;
    expect(masked[201]).toBe("‹TOKEN›");
    expect(masked[202]).toBe(masked);
    expect(masked).not.toBe(actual);
    expect(masked[0]).toBe("entry 0");
    expect(leaks(error)).toEqual([]);
    // What the test still holds is not changed.
    expect(actual[201]).toBe(SECRET);
  });

  it("masks a cyclic plain object and a class instance, keeping the cycle", () => {
    registerSecrets({ TOKEN: SECRET });
    class Node {
      next: Node | undefined;
      constructor(readonly text: string) {}
    }
    const wide: Record<string, unknown> = Object.fromEntries(entries(300).map((text, at) => [`k${at}`, text]));
    wide["secret"] = SECRET;
    wide["self"] = wide;
    const first = new Node(SECRET);
    first.next = first;
    const error = Object.assign(new Error("failed"), { actual: wide, expected: first });
    redactError(error);
    const maskedWide = (error as unknown as { actual: Record<string, unknown> }).actual;
    expect(maskedWide["secret"]).toBe("‹TOKEN›");
    expect(maskedWide["self"]).toBe(maskedWide);
    const maskedNode = (error as unknown as { expected: Node }).expected;
    expect(maskedNode).toBeInstanceOf(Node);
    expect(maskedNode.text).toBe("‹TOKEN›");
    expect(maskedNode.next).toBe(maskedNode);
    expect(leaks(error)).toEqual([]);
  });

  it("masks a cyclic Map and a cyclic Set past the limits, keeping the cycle", () => {
    registerSecrets({ TOKEN: SECRET });
    const map = new Map<string, unknown>(entries(300).map((text) => [text, text]));
    map.set("secret", SECRET);
    map.set("self", map);
    const set = new Set<unknown>(entries(300));
    set.add(SECRET);
    set.add(set);
    const error = Object.assign(new Error("failed"), { actual: map, expected: set });
    redactError(error);
    const maskedMap = (error as unknown as { actual: Map<string, unknown> }).actual;
    expect(maskedMap.get("secret")).toBe("‹TOKEN›");
    expect(maskedMap.get("self")).toBe(maskedMap);
    const maskedSet = (error as unknown as { expected: Set<unknown> }).expected;
    expect(maskedSet.has("‹TOKEN›")).toBe(true);
    expect(maskedSet.has(maskedSet)).toBe(true);
    expect(leaks(error)).toEqual([]);
  });

  it("masks two cycles that share an object, once each", () => {
    registerSecrets({ TOKEN: SECRET });
    const shared: Record<string, unknown> = { text: SECRET };
    const left: Record<string, unknown> = { shared };
    const right: Record<string, unknown> = { shared };
    shared["left"] = left;
    shared["right"] = right;
    left["right"] = right;
    right["left"] = left;
    const error = Object.assign(new Error("failed"), { actual: { left, right } });
    redactError(error);
    expect(leaks(error)).toEqual([]);
  });
});

describe("redactError on errors that are not ordinary objects", () => {
  it("masks the message an object reads from the error it was made from", () => {
    registerSecrets({ TOKEN: SECRET });
    const derived = Object.create(new Error(`bad ${SECRET}`)) as Error;
    const masked = redactError(derived) as Error;
    expect(masked.message).toBe("bad ‹TOKEN›");
    expect(leaks(masked)).toEqual([]);
  });

  it("masks a sealed error in place, keeping its message, stack and class", () => {
    registerSecrets({ TOKEN: SECRET });
    const sealed = Object.seal(new TypeError(`bad ${SECRET}`));
    const masked = redactError(sealed) as TypeError;
    expect(masked).toBe(sealed);
    expect(masked).toBeInstanceOf(TypeError);
    expect(masked.message).toBe("bad ‹TOKEN›");
    expect(masked.stack).toContain("‹TOKEN›");
    expect(masked.stack).not.toContain(SECRET);
    expect(Object.getOwnPropertyDescriptor(masked, "message")?.configurable).toBe(false);
  });

  it("leaves a frozen error that holds no secret as the same error", () => {
    registerSecrets({ TOKEN: SECRET });
    const frozen = Object.freeze(new RangeError("nothing to hide"));
    expect(redactError(frozen)).toBe(frozen);
  });
});

describe("redactError when the stack cannot be replaced and an error leads back to itself", () => {
  /** An error whose stack is a getter that cannot be redefined, with a setter that takes a write and keeps the old text. */
  const stubborn = (): Error => {
    const error = Object.assign(new TypeError("plain message"), { code: "AM9101" });
    Object.defineProperty(error, "stack", {
      get: () => `TypeError: plain message\n    at login (${SECRET})`,
      set: () => undefined,
      configurable: false,
    });
    return error;
  };

  it("points every way back at the copy, never at the original", () => {
    registerSecrets({ TOKEN: SECRET });
    const error = stubborn();
    const inner = Object.assign(new Error("inner"), { cause: error });
    Object.assign(error, { cause: inner });
    const masked = redactError(error) as TypeError & { cause: Error & { cause: unknown }; code: string };
    expect(masked).not.toBe(error);
    expect(masked).toBeInstanceOf(TypeError);
    expect(masked.name).toBe("TypeError");
    expect(masked.code).toBe("AM9101");
    expect(masked.message).toBe("plain message");
    expect(masked.stack).toContain("‹TOKEN›");
    expect(masked.cause.cause).toBe(masked);
    expect(leaks(masked)).toEqual([]);
    expect(leaks(masked.cause)).toEqual([]);
  });

  it("points every way back at the copy through a value in a field, a list and a map", () => {
    registerSecrets({ TOKEN: SECRET });
    const error = stubborn();
    const holder = { error, list: [error], map: new Map([["error", error]]) };
    Object.assign(error, { actual: holder });
    const masked = redactError(error) as Error & { actual: typeof holder };
    expect(masked).not.toBe(error);
    expect(masked.actual.error).toBe(masked);
    expect(masked.actual.list[0]).toBe(masked);
    expect(masked.actual.map.get("error")).toBe(masked);
    expect(leaks(masked)).toEqual([]);
  });
});

describe("redactError on arrays with holes and extra properties", () => {
  const masked = (actual: unknown): any => {
    const error = Object.assign(new Error("failed"), { actual });
    redactError(error);
    return (error as unknown as { actual: any[] }).actual;
  };

  /** The indices the array has, and its length: what a copy has to keep. */
  const shape = (list: readonly unknown[]): { readonly length: number; readonly indices: string[] } => ({
    length: list.length,
    indices: Object.keys(list).filter((key) => /^\d+$/u.test(key)),
  });

  it("keeps the length, the indices and the holes of a sparse array, before and after the secret", () => {
    registerSecrets({ TOKEN: SECRET });
    const sparse: unknown[] = [];
    sparse[2] = SECRET;
    sparse[5] = "after";
    const copy = masked(sparse);
    expect(copy).not.toBe(sparse);
    expect(shape(copy)).toEqual(shape(sparse));
    expect(copy[2]).toBe("‹TOKEN›");
    expect(copy[5]).toBe("after");
    for (const hole of [0, 1, 3, 4]) {
      expect(hole in copy).toBe(false);
    }
    expect(leaks(copy)).toEqual([]);
    expect(sparse[2]).toBe(SECRET);
  });

  it("keeps them when the array leads back to itself (the repro: the secret at 2, the array at 3)", () => {
    registerSecrets({ TOKEN: SECRET });
    const sparse: unknown[] = [];
    sparse[2] = SECRET;
    sparse[3] = sparse;
    const copy = masked(sparse);
    expect(copy).not.toBe(sparse);
    expect(copy.length).toBe(4);
    expect(Object.keys(copy)).toEqual(["2", "3"]);
    expect(0 in copy).toBe(false);
    expect(1 in copy).toBe(false);
    expect(copy[2]).toBe("‹TOKEN›");
    expect(copy[3]).toBe(copy);
    expect(leaks(copy)).toEqual([]);
  });

  it("keeps a trailing hole, with and without a cycle", () => {
    registerSecrets({ TOKEN: SECRET });
    const plain: unknown[] = ["first", SECRET];
    plain.length = 5;
    const plainCopy = masked(plain);
    expect(plainCopy.length).toBe(5);
    expect(Object.keys(plainCopy)).toEqual(["0", "1"]);
    expect(plainCopy[1]).toBe("‹TOKEN›");

    const cyclic: unknown[] = ["first", SECRET];
    cyclic.push(cyclic);
    cyclic.length = 6;
    const cyclicCopy = masked(cyclic);
    expect(cyclicCopy.length).toBe(6);
    expect(Object.keys(cyclicCopy)).toEqual(["0", "1", "2"]);
    expect(cyclicCopy[2]).toBe(cyclicCopy);
    for (const hole of [3, 4, 5]) {
      expect(hole in cyclicCopy).toBe(false);
    }
    expect(leaks(cyclicCopy)).toEqual([]);
  });

  it("keeps and masks a property of the array that is not an index, with and without a cycle", () => {
    registerSecrets({ TOKEN: SECRET });
    const tagged = Object.assign(["a", SECRET], { header: `Bearer ${SECRET}`, kept: "fine" });
    const copy = masked(tagged) as unknown as typeof tagged;
    expect(Array.isArray(copy)).toBe(true);
    expect(copy.header).toBe("Bearer ‹TOKEN›");
    expect(copy.kept).toBe("fine");
    expect(copy).toEqual(Object.assign(["a", "‹TOKEN›"], { header: "Bearer ‹TOKEN›", kept: "fine" }));
    expect(leaks(copy)).toEqual([]);

    const loop: any = [];
    loop[1] = SECRET;
    loop.note = SECRET;
    loop.self = loop;
    const loopCopy = masked(loop);
    expect(0 in loopCopy).toBe(false);
    expect(loopCopy.length).toBe(2);
    expect(loopCopy.note).toBe("‹TOKEN›");
    expect(loopCopy.self).toBe(loopCopy);
    expect(leaks(loopCopy)).toEqual([]);
  });

  it("leaves a sparse array that holds no secret as the same array", () => {
    registerSecrets({ TOKEN: SECRET });
    const sparse: unknown[] = [];
    sparse[3] = "fine";
    expect(masked(sparse)).toBe(sparse);
  });

  it("masks an array held by a Map or a plain object the same way", () => {
    registerSecrets({ TOKEN: SECRET });
    const sparse: unknown[] = [];
    sparse[1] = SECRET;
    sparse.length = 3;
    const copy = masked({ list: sparse, map: new Map([["list", sparse]]) }) as unknown as { list: unknown[]; map: Map<string, unknown[]> };
    for (const list of [copy.list, copy.map.get("list") as unknown[]]) {
      expect(list.length).toBe(3);
      expect(Object.keys(list)).toEqual(["1"]);
      expect(list[1]).toBe("‹TOKEN›");
    }
  });
});
