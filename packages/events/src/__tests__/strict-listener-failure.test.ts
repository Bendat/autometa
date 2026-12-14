import { describe, expect, it, vi } from "vitest";

import { EventDispatcher, STRICT_LISTENER_FAILURE, isStrictListenerFailure } from "../dispatcher.js";
import type { FeatureLifecycleEvent } from "../types.js";

const event = {
  type: "feature.started",
  feature: {
    id: "feature-1",
    name: "Checkout",
    uri: "features/checkout.feature",
    location: { line: 1, column: 1 },
    tags: [],
    comments: [],
  },
  timestamp: 1,
} as unknown as FeatureLifecycleEvent;

const withCause = (message: string, cause: unknown): Error => Object.assign(new Error(message), { cause });

const rejecting = (thrown: unknown, strict: boolean) => {
  const dispatcher = new EventDispatcher();
  dispatcher.subscribe<FeatureLifecycleEvent>(
    "feature.started",
    () => {
      throw thrown;
    },
    { strict, name: "asserting listener" }
  );
  return dispatcher.dispatch(event).then(
    () => undefined,
    (error: unknown) => error
  );
};

describe("a strict listener's failure is marked where the dispatcher rethrows it", () => {
  it("rethrows the listener's own error, marked, and not a copy", async () => {
    const original = new Error("the listener refused");
    const caught = await rejecting(original, true);

    expect(caught).toBe(original);
    expect(isStrictListenerFailure(caught)).toBe(true);
    // The mark is not part of what a user sees: not enumerable, so it is not in the error's keys, JSON or a spread.
    expect(Object.keys(original)).toEqual([]);
    expect(Object.getOwnPropertyDescriptor(original, STRICT_LISTENER_FAILURE)?.enumerable).toBe(false);
    expect(STRICT_LISTENER_FAILURE).toBe(Symbol.for("@autometa/events/strict-listener-failure"));
  });

  it("recognises the mark by its registered symbol, so a second copy of the package does too", () => {
    const error = new Error("from another copy");
    Object.defineProperty(error, Symbol.for("@autometa/events/strict-listener-failure"), { value: true });

    expect(isStrictListenerFailure(error)).toBe(true);
  });

  it("does not mark an isolated (non-strict) listener's error, which never reaches the caller", async () => {
    const original = new Error("isolated");
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    const caught = await rejecting(original, false);
    warn.mockRestore();

    expect(caught).toBeUndefined();
    expect(isStrictListenerFailure(original)).toBe(false);
  });

  it("is not true of an ordinary error, or of anything that is not an object", () => {
    expect(isStrictListenerFailure(new Error("ordinary"))).toBe(false);
    expect(isStrictListenerFailure("text")).toBe(false);
    expect(isStrictListenerFailure(undefined)).toBe(false);
    expect(isStrictListenerFailure(null)).toBe(false);
  });

  it("is found through `cause`, where a step's error may wrap it", async () => {
    const caught = await rejecting(new Error("the listener refused"), true);
    const wrapped = withCause("step failed", withCause("in between", caught));

    expect(isStrictListenerFailure(wrapped)).toBe(true);
  });

  it("stops on a cause that loops", () => {
    const first: { cause?: unknown } = {};
    const second: { cause?: unknown } = { cause: first };
    first.cause = second;

    expect(isStrictListenerFailure(first)).toBe(false);
  });

  it("wraps a thrown primitive, which cannot carry a mark, in an error with the primitive as its cause", async () => {
    const caught = await rejecting("not an Error", true);

    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe("not an Error");
    expect((caught as Error).cause).toBe("not an Error");
    expect(isStrictListenerFailure(caught)).toBe(true);
  });

  it("wraps a frozen error, which cannot be marked, keeping it as the cause", async () => {
    const frozen = Object.freeze(new Error("frozen"));
    const caught = await rejecting(frozen, true);

    expect(caught).not.toBe(frozen);
    expect((caught as Error).message).toBe("frozen");
    expect((caught as Error).cause).toBe(frozen);
    expect(isStrictListenerFailure(caught)).toBe(true);
  });
});
