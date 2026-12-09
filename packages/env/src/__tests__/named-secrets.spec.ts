import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearSecrets, redact, registerNamedSecrets } from "../index";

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

describe("registerNamedSecrets (D-96 item 3, reporting.redact)", () => {
  it("registers the value of each named variable under its own name, whatever the name looks like", () => {
    registerNamedSecrets(["CAFE_RELAY_ADDRESS", "PARTNER_SITE"], {
      CAFE_RELAY_ADDRESS: "relay-7f3a-in-the-city",
      PARTNER_SITE: "https://partner.example.test/hook",
    });
    expect(redact("dial relay-7f3a-in-the-city")).toBe("dial ‹CAFE_RELAY_ADDRESS›");
    expect(redact("GET https://partner.example.test/hook")).toBe("GET ‹PARTNER_SITE›");
    expect(warn).not.toHaveBeenCalled();
  });

  it("ignores a name that is not set, and one that is empty, without a warning", () => {
    registerNamedSecrets(["CAFE_UNSET_THING", "CAFE_EMPTY_THING"], { CAFE_EMPTY_THING: "" });
    expect(redact("anything at all")).toBe("anything at all");
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns with AM2530 for a value under the floor, naming the variable and never the value", () => {
    registerNamedSecrets(["CAFE_RELAY_PIN"], { CAFE_RELAY_PIN: "a1b2c" });
    expect(warn).toHaveBeenCalledTimes(1);
    const [message, options] = warn.mock.calls[0] as [string, { code: string }];
    expect(options.code).toBe("AM2530");
    expect(message).toContain("CAFE_RELAY_PIN is declared secret but is shorter than 6 characters");
    expect(message).not.toContain("a1b2c");
    expect(redact("pin a1b2c")).toBe("pin a1b2c");
  });

  it("reads process.env by default", () => {
    vi.stubEnv("CAFE_RELAY_NAMED_PROCESS", "relay-process-value-9");
    try {
      registerNamedSecrets(["CAFE_RELAY_NAMED_PROCESS"]);
      expect(redact("via relay-process-value-9")).toBe("via ‹CAFE_RELAY_NAMED_PROCESS›");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("refuses an entry that is not a variable name, and never repeats it", () => {
    const pasted = "my secret value";
    let thrown: unknown;
    try {
      registerNamedSecrets([pasted], { [pasted]: "x" });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(TypeError);
    expect((thrown as Error).message).toContain("environment variable names");
    expect((thrown as Error).message).not.toContain(pasted);
  });

  it("refuses a name that starts with a digit or holds a dash", () => {
    expect(() => registerNamedSecrets(["1CAFE"], {})).toThrow(TypeError);
    expect(() => registerNamedSecrets(["CAFE-RELAY"], {})).toThrow(TypeError);
  });
});
