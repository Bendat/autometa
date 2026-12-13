import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearSecrets, redact, registerEnvironmentSecrets, registerSecrets, secretsFromEnvironment } from "../index";

const spyOnWarnings = () => vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
let warn: ReturnType<typeof spyOnWarnings>;

beforeEach(() => {
  clearSecrets();
  warn = spyOnWarnings();
});

afterEach(() => {
  warn.mockRestore();
  clearSecrets();
});

describe("a declared secret shorter than the floor (D-96 item 2)", () => {
  it("warns with AM2530, names the key and never shows the value", () => {
    registerSecrets({ CAFE_PIN: ["s3cr3"] });
    expect(warn).toHaveBeenCalledTimes(1);
    const [message, options] = warn.mock.calls[0] as [string, { code: string; type: string }];
    expect(options).toEqual({ type: "AutometaEnvWarning", code: "AM2530" });
    expect(message).toMatch(/^AM2530: CAFE_PIN /u);
    expect(message).toContain("CAFE_PIN is declared secret but is shorter than 6 characters, so it is not masked");
    expect(message).not.toContain("s3cr3");
  });

  it("does not mask the short value", () => {
    registerSecrets({ CAFE_PIN: "s3cr3" });
    expect(redact("pin s3cr3")).toBe("pin s3cr3");
  });

  it("warns once per key per process", () => {
    registerSecrets({ CAFE_PIN: "s3cr3" });
    registerSecrets({ CAFE_PIN: "abcde" });
    registerSecrets({ OTHER_PIN: "abcde" });
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("is silent for a long value and for an unset (empty) one", () => {
    registerSecrets({ CAFE_TOKEN: "hunter2-hunter2", CAFE_EMPTY: "" });
    expect(warn).not.toHaveBeenCalled();
  });

  it("is silent for name-based fallback values under the floor", () => {
    registerEnvironmentSecrets({ CAFE_PIN_TOKEN: "abc", TOKEN_TTL: "3600", SHORT_PASSWORD: "abcde", API_KEY_ROTATION: "true" });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("the name-based fallback", () => {
  it("keeps the values of variables whose names look like secrets", () => {
    expect(
      secretsFromEnvironment({
        API_TOKEN: "tok-1234567",
        db_password: "hunter2-hunter2",
        STRIPE_API_KEY: "sk_live_abcdef123456",
        PATH: "/usr/local/bin:/usr/bin",
        EMPTY_SECRET: "",
        UNSET_TOKEN: undefined,
      })
    ).toEqual({ API_TOKEN: "tok-1234567", db_password: "hunter2-hunter2", STRIPE_API_KEY: "sk_live_abcdef123456" });
  });

  it("skips settings that only have a secret-looking name", () => {
    expect(
      secretsFromEnvironment({
        AUTH_TOKEN_REFRESH: "false",
        API_KEY_ROTATION: "true",
        TOKEN_TTL: "3600",
        TOKEN_TTL_SECONDS: "1234567890",
        PASSWORD_MIN_LENGTH: "12",
        SECRET_MODE: "off",
        SECRET_RATIO: "0.7500000",
        SHORT_TOKEN: "abc1234",
        FEATURE_CREDENTIALS_ENABLED: "TRUE",
      })
    ).toEqual({});
  });

  it("keeps a value of exactly eight characters that is not a number or flag", () => {
    expect(secretsFromEnvironment({ API_TOKEN: "abcd1234" })).toEqual({ API_TOKEN: "abcd1234" });
  });

  it("registers with the redactor, so output is masked", () => {
    registerEnvironmentSecrets({ SERVICE_TOKEN: "tok-live-9876543" });
    expect(redact("Authorization: tok-live-9876543")).toBe("Authorization: ‹SERVICE_TOKEN›");
  });

  it("reads process.env by default", () => {
    vi.stubEnv("CAFE_SERVICE_TOKEN", "tok-live-process-1");
    try {
      registerEnvironmentSecrets();
      expect(redact("x tok-live-process-1")).toBe("x ‹CAFE_SERVICE_TOKEN›");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
