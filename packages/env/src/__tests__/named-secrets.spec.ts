import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearSecrets, loadEnvPool, redact, registerNamedSecrets, registerPoolSecrets } from "../index";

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

describe("registerPoolSecrets: the values the run's env pool gives (D-96 item 3)", () => {
  /** A pool over in-memory files: the layers are read as the run reads them, with no disk. */
  const poolOf = (files: Record<string, string>, environment = "default", processEnv: Record<string, string> = {}) =>
    loadEnvPool({
      root: "/project",
      environment,
      processEnv,
      ci: false,
      readFile: (path) => files[path.slice("/project/".length)],
    });

  it("masks a name set only in .env", () => {
    const pool = poolOf({ ".env": "CAFE_RELAY_FILE=relay-file-value-1\n" });
    registerPoolSecrets(["CAFE_RELAY_FILE"], pool);
    expect(redact("dial relay-file-value-1")).toBe("dial ‹CAFE_RELAY_FILE›");
    expect(warn).not.toHaveBeenCalled();
  });

  it("masks a name set only in .env.<profile> when that profile is the run's", () => {
    const files = { ".env": "", ".env.ci": "CAFE_RELAY_CI=relay-ci-value-1\n" };
    registerPoolSecrets(["CAFE_RELAY_CI"], poolOf(files, "default"));
    expect(redact("dial relay-ci-value-1")).toBe("dial relay-ci-value-1");
    registerPoolSecrets(["CAFE_RELAY_CI"], poolOf(files, "ci"));
    expect(redact("dial relay-ci-value-1")).toBe("dial ‹CAFE_RELAY_CI›");
  });

  it("still masks a name set in the process environment", () => {
    registerPoolSecrets(["CAFE_RELAY_PROC"], poolOf({}, "default", { CAFE_RELAY_PROC: "relay-proc-value-1" }));
    expect(redact("dial relay-proc-value-1")).toBe("dial ‹CAFE_RELAY_PROC›");
  });

  it("lets the process environment win over a file, as the run does", () => {
    const pool = poolOf({ ".env": "CAFE_RELAY_BOTH=file-value-1234\n" }, "default", { CAFE_RELAY_BOTH: "process-value-5678" });
    registerPoolSecrets(["CAFE_RELAY_BOTH"], pool);
    expect(redact("file-value-1234 process-value-5678")).toBe("file-value-1234 ‹CAFE_RELAY_BOTH›");
  });

  it("ignores a name that no layer sets", () => {
    registerPoolSecrets(["CAFE_RELAY_NOWHERE"], poolOf({ ".env": "OTHER=1\n" }));
    expect(redact("nothing here")).toBe("nothing here");
    expect(warn).not.toHaveBeenCalled();
  });
});
