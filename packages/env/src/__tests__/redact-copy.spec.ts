import { afterEach, describe, expect, it } from "vitest";

import { clearSecrets, redactError, registerSecrets } from "../index";
import { leaksOf } from "./reachable";

const SECRET = "hunter2-hunter2";

afterEach(() => clearSecrets());

describe("redactError with copy", () => {
  it("masks a copy of the error and leaves the error as it was thrown", () => {
    registerSecrets({ TOKEN: SECRET });
    const cause = new TypeError(`inner ${SECRET}`);
    const error = Object.assign(new RangeError(`bad ${SECRET}`), { cause, code: "E_BAD", detail: { token: SECRET } });
    const stack = error.stack;

    const masked = redactError(error, { copy: true }) as typeof error;

    expect(masked).not.toBe(error);
    expect(masked).toBeInstanceOf(RangeError);
    expect(masked.code).toBe("E_BAD");
    expect(leaksOf(masked, SECRET)).toEqual([]);
    expect(masked.message).toBe("bad ‹TOKEN›");
    expect(masked.cause.message).toBe("inner ‹TOKEN›");
    // The original, and everything it holds, is untouched.
    expect(error.message).toBe(`bad ${SECRET}`);
    expect(error.stack).toBe(stack);
    expect(error.cause).toBe(cause);
    expect(cause.message).toBe(`inner ${SECRET}`);
    expect(error.detail.token).toBe(SECRET);
  });

  it("copies the errors an aggregate holds, and keeps a cycle a cycle", () => {
    registerSecrets({ TOKEN: SECRET });
    const first = new Error(`one ${SECRET}`);
    const second = Object.assign(new Error(`two ${SECRET}`), { cause: first as unknown });
    (first as { cause?: unknown }).cause = second;
    const aggregate = Object.assign(new Error(`all ${SECRET}`), { errors: [first, second] });

    const masked = redactError(aggregate, { copy: true }) as typeof aggregate;

    expect(leaksOf(masked, SECRET)).toEqual([]);
    expect(masked.errors[0]).not.toBe(first);
    expect((masked.errors[0] as { cause?: unknown }).cause).toBe(masked.errors[1]);
    expect(first.message).toBe(`one ${SECRET}`);
    expect(second.message).toBe(`two ${SECRET}`);
    expect(aggregate.errors).toEqual([first, second]);
  });

  it("is the same as redactError when no secret is registered, or the value is not an error", () => {
    const error = new Error(`bad ${SECRET}`);
    expect(redactError(error, { copy: true })).toBe(error);
    registerSecrets({ TOKEN: SECRET });
    expect(redactError(`bad ${SECRET}`, { copy: true })).toBe("bad ‹TOKEN›");
    expect(redactError(null, { copy: true })).toBeNull();
  });

  it("returns the error itself, with its causes, when a secret is registered but none is in it", () => {
    registerSecrets({ TOKEN: SECRET });
    const cause = new Error("ENOENT: open 'missing.json'");
    const error = Object.assign(new Error("could not read the file"), { cause, detail: { path: "missing.json" } });
    const masked = redactError(error, { copy: true });
    expect(masked).toBe(error);
    expect((masked as typeof error).cause).toBe(cause);
  });

  it("copies when only a cause, a field or the stack of the error holds the secret", () => {
    registerSecrets({ TOKEN: SECRET });
    const viaCause = Object.assign(new Error("clean"), { cause: new Error(`inner ${SECRET}`) });
    const viaField = Object.assign(new Error("clean"), { detail: { token: SECRET } });
    const viaStack = new Error("clean");
    viaStack.stack = `Error: clean\n    at ${SECRET}`;
    for (const error of [viaCause, viaField, viaStack]) {
      const masked = redactError(error, { copy: true });
      expect(masked).not.toBe(error);
      expect(leaksOf(masked, SECRET)).toEqual([]);
    }
    expect((viaCause.cause as Error).message).toContain(SECRET);
    expect(viaField.detail.token).toBe(SECRET);
    expect(viaStack.stack).toContain(SECRET);
  });

  it("still masks in place without it", () => {
    registerSecrets({ TOKEN: SECRET });
    const error = new Error(`bad ${SECRET}`);
    expect(redactError(error)).toBe(error);
    expect(error.message).toBe("bad ‹TOKEN›");
  });
});
