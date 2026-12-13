import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  clearSecrets, defineEnv, describeRequirement, e, evaluateRequirement, isRequirement, loadEnvPool, parseDotenv, redact, redactError,
  registerSecrets, requirementKeys, resolveNodeEnv, type EnvSourceOptions,
} from "../index";

const files = (table: Record<string, string>): ((path: string) => string | undefined) => (path) => table[path.split("\\").join("/").split("/").pop() ?? ""];

describe("parseDotenv", () => {
  it("reads KEY=value, export, comments, quotes, escapes and ${...} expansion", () => {
    const text = [
      "# a comment", "", "A=1", "export B = two", "C='single $A #kept'", 'D="line\\nbreak and ${A}"', "E=plain # trailing", "F=${MISSING:-fallback}", "G=${A}${B}",
      'H="spans', 'two lines"', "not a line",
    ].join("\n");
    const found = Object.fromEntries(parseDotenv(text).map((entry) => [entry.key, entry.value]));
    expect(found).toEqual({ A: "1", B: "two", C: "single $A #kept", D: "line\nbreak and 1", E: "plain", F: "fallback", G: "1two", H: "spans\ntwo lines" });
  });

  it("records the line each entry starts on, and reads CRLF files", () => {
    expect(parseDotenv("A=1\r\n\r\nB=2\r\n")).toEqual([{ key: "A", value: "1", line: 1 }, { key: "B", value: "2", line: 3 }]);
  });
});

describe("the layers, lowest first", () => {
  const table = { ".env": "A=env\nB=env\nC=env\nD=env\nE=env", ".env.staging": "B=staging\nC=staging\nD=staging\nE=staging", ".env.local": "C=local\nD=local\nE=local", ".env.staging.local": "D=staging-local\nE=staging-local" };
  const load = (options: Partial<EnvSourceOptions> = {}) =>
    loadEnvPool({ root: "/project", environment: "staging", processEnv: {}, readFile: files(table), ...options });
  const valueOf = (pool: ReturnType<typeof load>, key: string) => pool.values.get(key);

  it("goes .env, .env.{profile}, .env.local, .env.{profile}.local, the process, then --env", () => {
    const pool = load({ processEnv: { E: "process", F: "process" }, overrides: { F: "cli" } });
    expect(["A", "B", "C", "D", "E", "F"].map((key) => valueOf(pool, key)?.value)).toEqual(["env", "staging", "local", "staging-local", "process", "cli"]);
    expect(valueOf(pool, "D")?.source).toBe("file:.env.staging.local:1");
    expect(valueOf(pool, "E")?.source).toBe("process");
    expect(pool.files).toEqual([".env", ".env.staging", ".env.local", ".env.staging.local"]);
  });

  it("reads no profile file for the default profile, or for a name that cannot be a file name", () => {
    expect(load({ environment: "default" }).files).toEqual([".env", ".env.local"]);
    const odd = load({ environment: "../x" });
    expect(odd.files).toEqual([".env", ".env.local"]);
    expect(odd.notices[0]).toContain("cannot be part of a file name");
  });

  it("skips .local files in CI, with a notice", () => {
    const pool = load({ processEnv: { CI: "true" } });
    expect(pool.files).toEqual([".env", ".env.staging"]);
    expect(pool.notices).toEqual(["Skipped .env.local: CI is set, so local override files are not read.", "Skipped .env.staging.local: CI is set, so local override files are not read."]);
    expect(valueOf(pool, "C")?.value).toBe("staging");
  });

  it("lets a blank value fall through to the layer below", () => {
    expect(valueOf(load({ readFile: files({ ".env": "A=base", ".env.local": "A=" }) }), "A")?.value).toBe("base");
  });

  it("expands ${NAME} from earlier layers and from the process", () => {
    const pool = load({ processEnv: { HOST: "h.test" }, readFile: files({ ".env": "BASE=http://${HOST}", ".env.staging": "URL=${BASE}/api" }) });
    expect(valueOf(pool, "URL")?.value).toBe("http://h.test/api");
  });

  it("resolves a node's keys from the pool, with each value's source", () => {
    const schema = defineEnv({ B: e.string(), Z: e.string().default("zed") });
    const resolved = resolveNodeEnv(schema, load());
    expect(resolved.values).toEqual({ B: "staging", Z: "zed" });
    expect(resolved.sources).toEqual({ B: "file:.env.staging:1", Z: "default" });
  });
});

describe("requirements", () => {
  const sets = { anyOf: ["IMPORT_TOKEN", { allOf: ["ISSUER", "SUBJECT"] }] } as const;

  it("describe themselves as a sentence, list their keys and recognise their shape", () => {
    expect(describeRequirement(sets)).toBe("IMPORT_TOKEN or (ISSUER and SUBJECT)");
    expect(requirementKeys(sets)).toEqual(["IMPORT_TOKEN", "ISSUER", "SUBJECT"]);
    expect(isRequirement(sets)).toBe(true);
    expect(isRequirement({ allOf: [] })).toBe(false);
    expect(isRequirement({ allOf: ["A"], anyOf: ["B"] })).toBe(false);
  });

  it("are met by any branch of anyOf and all of allOf", () => {
    const has = (...keys: string[]) => (key: string) => keys.includes(key);
    expect(evaluateRequirement(sets, has("IMPORT_TOKEN")).met).toBe(true);
    expect(evaluateRequirement(sets, has("ISSUER", "SUBJECT")).met).toBe(true);
    expect(evaluateRequirement(sets, has("ISSUER")).met).toBe(false);
  });
});

describe("the redactor", () => {
  afterEach(clearSecrets);

  it("masks a secret as written, URL-encoded and in base64, longest first, naming the key", () => {
    registerSecrets({ TOKEN: "s3cret value", PREFIX: "s3cret", SHORT: "abc" });
    expect(redact("a s3cret value b")).toBe("a ‹TOKEN› b");
    expect(redact("q=" + encodeURIComponent("s3cret value"))).toBe("q=‹TOKEN›");
    expect(redact(Buffer.from("s3cret value").toString("base64"))).toBe("‹TOKEN›");
    expect(redact("abc stays")).toBe("abc stays");
  });

  it("masks an error's message and stack in place, and a thrown string", () => {
    registerSecrets({ TOKEN: "hunter2hunter2" });
    const error = new Error("bad login hunter2hunter2");
    expect(redactError(error)).toBe(error);
    expect(error.message).toBe("bad login ‹TOKEN›");
    expect(error.stack).not.toContain("hunter2hunter2");
    expect(redactError("x hunter2hunter2")).toBe("x ‹TOKEN›");
  });

  it("changes nothing when no secret is registered", () => {
    expect(redact("anything")).toBe("anything");
  });
});

describe("a .env file that cannot be read", () => {
  const canDenyReading = process.platform !== "win32" && process.getuid?.() !== 0;

  it.skipIf(!canDenyReading)("is AM2524, naming the file and why, instead of the file system's own error", () => {
    const root = mkdtempSync(join(tmpdir(), "autometa-env-"));
    try {
      writeFileSync(join(root, ".env"), "A=1\n");
      chmodSync(join(root, ".env"), 0o000);

      expect(() => loadEnvPool({ root, environment: "default", processEnv: {} })).toThrowError(/^AM2524: \.env cannot be read: EACCES/u);
    } finally {
      chmodSync(join(root, ".env"), 0o600);
      rmSync(root, { recursive: true, force: true });
    }
  });
});
