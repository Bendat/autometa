import { describe, expect, it } from "vitest";

import { REDACTED, isSecret, redactLabel, redactLine } from "./redact.js";

describe("redaction", () => {
  it("masks API keys, bearer tokens and JWTs in a raw line, and leaves the JSON valid", () => {
    const line = JSON.stringify({
      a: "key sk_live_abc123XYZ",
      b: "Authorization: Bearer abcdefghijklmnop123",
      c: "eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.c2lnbmF0dXJl",
    });
    const redacted = redactLine(line);
    expect(redacted).not.toMatch(
      /sk_live_abc123XYZ|abcdefghijklmnop123|eyJhbGciOiJIUzI1/
    );
    expect(JSON.parse(redacted)).toEqual({
      a: `key ${REDACTED}`,
      b: `Authorization: ${REDACTED}`,
      c: REDACTED,
    });
  });

  it("returns a line with nothing secret-shaped as it was", () => {
    const line = '{"text":"I order 2 espresso"}';
    expect(redactLine(line)).toBe(line);
  });

  it("knows what is secret, and masks text for people", () => {
    expect(isSecret("Bearer abcdefghijklmnop123")).toBe(true);
    expect(isSecret(REDACTED)).toBe(true);
    expect(isSecret("latte")).toBe(false);
    expect(redactLabel("token sk_test_123abc here")).toBe(
      `token ${REDACTED} here`
    );
  });
});
