import { describe, expect, it } from "vitest";

import { EnsureError, ensure } from "../index";

/** The message an assertion throws, as the reporter prints it. */
function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof EnsureError) {
      return error.message;
    }
    throw error;
  }
  throw new Error("expected the assertion to fail");
}

describe("an assertion's failure message says each thing once", () => {
  it("prints a scalar comparison as its header, its verdict and the two values, with no diff and no Matcher line", () => {
    expect(messageOf(() => ensure(201).toBe(200))).toBe(
      "ensure(received).toBe(expected)\nExpected values to be strictly equal\n\nExpected: 200\nReceived: 201"
    );
  });

  it("keeps the diff when a value prints on more than one line", () => {
    const message = messageOf(() => ensure({ a: 1, b: [1, 2] }).toEqual({ a: 2, b: [1, 2] }));

    expect(message.startsWith("ensure(received).toEqual(expected)\nExpected values to be deeply equal\n\nExpected: {")).toBe(true);
    expect(message).toContain("- Expected");
    expect(message).toContain("+ Received");
    expect(message.match(/Expected:/g)).toHaveLength(1);
    expect(message.match(/Received:/g)).toHaveLength(1);
  });

  it("does not print a diff for two single-line strings that differ", () => {
    const message = messageOf(() => ensure("apple").toBe("pear"));

    expect(message).not.toContain("- Expected");
    expect(message).not.toContain("Matcher:");
  });

  it("adds a Matcher line when the first line does not name the matcher", () => {
    const error = new EnsureError({ matcher: "toBeWhatever", message: "Something else failed" });

    expect(error.message).toBe("Something else failed\n\nMatcher: toBeWhatever");
  });

  it("does not repeat the matcher when the header names it, as on a rejected promise", async () => {
    const error: unknown = await ensure(Promise.reject(new Error("no status"))).resolves.toBe(1).then(
      () => undefined,
      (reason: unknown) => reason
    );

    expect((error as EnsureError).message).not.toContain("Matcher:");
  });

  it("keeps the EnsureError fields as they were", () => {
    try {
      ensure(201).toBe(200);
      throw new Error("expected the assertion to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(EnsureError);
      const failure = error as EnsureError;
      expect(failure.matcher).toBe("toBe");
      expect(failure.actual).toBe(201);
      expect(failure.expected).toBe(200);
    }
  });
});
