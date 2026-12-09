import { describe, expect, it } from "vitest";

import { createThrownRelay, reportThrown, runWithThrownRelay } from "../thrown-relay";

describe("the thrown relay", () => {
  it("hands back what was thrown for the error that was reported, including null and undefined", () => {
    const relay = createThrownRelay();
    const masked = new Error("masked");
    runWithThrownRelay(relay, () => reportThrown(undefined, masked));
    expect(relay.thrownFor(masked)).toEqual({ value: undefined });
    expect(relay.thrownFor(new Error("masked"))).toBeUndefined();
  });

  it("keeps the first thrown value when the host is asked again about the error it made", () => {
    const relay = createThrownRelay();
    runWithThrownRelay(relay, () => {
      reportThrown("raw", "masked once");
      reportThrown("masked once", "masked twice");
    });
    expect(relay.thrownFor("masked twice")).toEqual({ value: "raw" });
    expect(relay.thrownFor("masked once")).toBeUndefined();
  });

  it("takes a new throw as a new value", () => {
    const relay = createThrownRelay();
    runWithThrownRelay(relay, () => {
      reportThrown("first", "masked first");
      reportThrown("second", "masked second");
    });
    expect(relay.thrownFor("masked second")).toEqual({ value: "second" });
    expect(relay.thrownFor("masked first")).toBeUndefined();
  });

  it("does nothing outside a step or a hook", () => {
    expect(() => reportThrown("raw", "masked")).not.toThrow();
  });
});
