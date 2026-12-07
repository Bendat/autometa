import { afterEach, describe, expect, it } from "vitest";

import { clearSecrets, defineEnv, deriveEnv, e, EMPTY_ENV, envProblem, loadEnvPool, parseDotenv, redact, redactError, registerSecrets, resolveNodeEnv } from "../index";

const poolOf = (files: Record<string, string | Buffer>, processEnv: Record<string, string> = {}, extra: Partial<Parameters<typeof loadEnvPool>[0]> = {}) =>
  loadEnvPool({
    root: "/p",
    environment: "default",
    processEnv,
    caseInsensitive: false,
    readFile: (path) => {
      const found = files[path.split("\\").join("/").split("/").pop() ?? ""];
      return found === undefined ? undefined : typeof found === "string" ? found : decode(found);
    },
    ...extra,
  });
const decode = (bytes: Buffer): string => bytes.toString("utf8");

afterEach(() => clearSecrets());

describe("a .env file that cannot be read", () => {
  it("names the file and the line of a quoted value that is never closed, instead of swallowing the rest", () => {
    expect(() => poolOf({ ".env": 'A=1\nE="abc\nF=2\nG=3\n' })).toThrow(/AM2524 {2}\.env:2: the double-quoted value of E is never closed/);
    expect(() => parseDotenv("K='open\nL=2")).toThrow(/single-quoted value of K/);
    // A quoted value that does close, over several lines, still works.
    expect(parseDotenv('H="a\nb"\nI=2').map((entry) => entry.value)).toEqual(["a\nb", "2"]);
  });

  it("reads UTF-16 with a byte order mark (PowerShell 5) and a UTF-8 BOM, and refuses a file with NULs and no mark", async () => {
    const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "env-bom-"));
    try {
      writeFileSync(join(dir, ".env"), Uint8Array.from([0xff, 0xfe, ...Buffer.from("API_KEY=abc123\r\nB=2\r\n", "utf16le")]));
      const pool = loadEnvPool({ root: dir, environment: "default", processEnv: {} });
      expect(pool.get("API_KEY")?.value).toBe("abc123");
      writeFileSync(join(dir, ".env"), Uint8Array.from([0xef, 0xbb, 0xbf, ...Buffer.from("FIRST=1\n")]));
      expect(loadEnvPool({ root: dir, environment: "default", processEnv: {} }).get("FIRST")?.value).toBe("1");
      writeFileSync(join(dir, ".env"), Uint8Array.from([65, 0, 61, 0, 98, 0]));
      expect(() => loadEnvPool({ root: dir, environment: "default", processEnv: {} })).toThrow(/\.env cannot be read: it holds NUL bytes/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("expansion and case", () => {
  it("expands ${NAME} from the process first, as the key itself resolves", () => {
    const pool = poolOf({ ".env": "BASE=http://file\nURL=${BASE}/x" }, { BASE: "http://proc" });
    expect(pool.get("BASE")?.value).toBe("http://proc");
    expect(pool.get("URL")?.value).toBe("http://proc/x");
  });

  it("looks the process up without regard to case where the platform does", () => {
    const files = { ".env": "cafe_url=from-file\nCAFE_URL=from-file-upper" };
    expect(poolOf(files, { Cafe_Url: "from-process" }, { caseInsensitive: true }).get("CAFE_URL")?.value).toBe("from-process");
    expect(poolOf(files, { Cafe_Url: "from-process" }).get("CAFE_URL")?.value).toBe("from-file-upper");
  });

  it("keeps the notices, and the AM2524 report prints them", () => {
    const pool = poolOf({}, {}, { environment: "ci:linux" });
    expect(pool.notices[0]).toContain('The profile name "ci:linux" cannot be part of a file name');
    const resolved = resolveNodeEnv(defineEnv({ NEEDED: e.string() }), pool);
    expect(envProblem("root", resolved, pool).message).toContain("note: The profile name \"ci:linux\"");
  });
});

describe("defaults", () => {
  it("run the narrowing guards of a refinement on a default that is not text, as on one that is, where the node is declared", () => {
    const root = defineEnv({ SEATS: e.int().default(12), MODE: e.string().default("local") });
    expect(() => deriveEnv((parent: any) => ({ SEATS: parent.SEATS.narrow((n: number): n is 3 => n < 5) }), root, "shop")).toThrow(
      /AM2521 {2}on "shop": env key SEATS: the default 12 does not satisfy the narrowing check/
    );
    expect(() => deriveEnv((parent: any) => ({ MODE: parent.MODE.narrow((m: string): m is "x" => m !== "local") }), root, "shop")).toThrow(/on "shop": env key MODE/);
  });

  it("copy and freeze a default that is an array or an object, so a step cannot change what the next scenario reads", () => {
    const schema = defineEnv({ LST: e.list(e.string()).default([] as string[]), J: e.json().default({ a: [1] }) });
    const first = resolveNodeEnv(schema, poolOf({}));
    expect(Object.isFrozen(first.values["LST"])).toBe(true);
    expect(Object.isFrozen((first.values["J"] as { a: number[] }).a)).toBe(true);
    const second = resolveNodeEnv(schema, poolOf({}));
    expect(second.values["J"]).not.toBe(first.values["J"]);
    // A parsed value is frozen too.
    const parsed = resolveNodeEnv(defineEnv({ J: e.json() }), poolOf({}, { J: '{"a":[1]}' }));
    expect(Object.isFrozen((parsed.values["J"] as { a: number[] }).a)).toBe(true);
  });

  it("make a secret of a default that is not text, with its own texts for the redactor", () => {
    const resolved = resolveNodeEnv(defineEnv({ PIN: e.int().secret().default(123456), J: e.json().secret().default({ token: "abcdefgh" }) }), poolOf({}));
    expect(resolved.secretKeys).toEqual(["PIN", "J"]);
    expect(resolved.secrets["PIN"]).toContain("123456");
    registerSecrets(resolved.secrets);
    expect(redact("pin 123456 and " + JSON.stringify({ token: "abcdefgh" }))).toBe("pin ‹PIN› and ‹J›");
  });
});

describe("a secret that fails validation", () => {
  const echoing = {
    "~standard": {
      version: 1 as const,
      validate: (value: unknown) => ({ issues: [{ message: `Invalid format: Expected /^sk_/ but received "${String(value)}"`, path: ["token"] }] }),
    },
  };

  it("never reaches the report through the validator's issue text, and is masked if it is printed anyway", () => {
    const schema = defineEnv({ K: e.from(echoing).secret(), P: e.from(echoing) });
    const resolved = resolveNodeEnv(schema, poolOf({}, { K: "mysecretvalue", P: "plainvalue" }));
    const report = envProblem("root", resolved, poolOf({})).message;
    expect(report).not.toContain("mysecretvalue");
    expect(report).toContain("K: expected a value the schema accepts (it objected at token), got a value of 13 characters (from process)");
    // A key that is not secret keeps the validator's own words.
    expect(report).toContain('P: Invalid format: Expected /^sk_/ but received "plainvalue"');
    // The rejected text still joins the redactor.
    registerSecrets(resolved.secrets);
    expect(redact("saw mysecretvalue")).toBe("saw ‹K›");
  });
});

describe("the redactor", () => {
  it("masks a secret trimmed, JSON-escaped and as the parsed value, not only as written", () => {
    registerSecrets({ URLK: ["https://u:pwpwpw@h.example/\n"], PEM: ['line1\nline2"q'] });
    expect(redact("connecting to https://u:pwpwpw@h.example/ ...")).toBe("connecting to ‹URLK› ...");
    expect(redact(JSON.stringify({ k: 'line1\nline2"q' }))).toBe('{"k":"‹PEM›"}');
  });

  it("masks actual, expected, reason, cause and the entries of an aggregate, down to the last", () => {
    registerSecrets({ TOK: "sekret-token-1" });
    const inner = new Error("inner sekret-token-1");
    const error = Object.assign(new Error("Received: sekret-token-1"), {
      cause: inner,
      actual: "sekret-token-1",
      expected: { list: ["sekret-token-1"] },
      reason: "sekret-token-1",
      failures: [new Error("one sekret-token-1")],
    }) as Error & Record<string, any>;
    redactError(error);
    expect(error.message).toBe("Received: ‹TOK›");
    expect(error.actual).toBe("‹TOK›");
    expect(error.expected).toEqual({ list: ["‹TOK›"] });
    expect(error.reason).toBe("‹TOK›");
    expect((error.cause as Error).message).toBe("inner ‹TOK›");
    expect(error.failures[0].message).toBe("one ‹TOK›");
    expect(error.stack).not.toContain("sekret-token-1");
  });

  it("masks an error made in another realm, which is not an instance of this realm's Error", async () => {
    const { runInNewContext } = await import("node:vm");
    registerSecrets({ TOK: "sekret-token-1" });
    const foreign = runInNewContext("new Error('connect failed for https://u:sekret-token-1@host')") as Error;
    expect(foreign instanceof Error).toBe(false);
    expect((redactError(foreign) as Error).message).toBe("connect failed for https://u:‹TOK›@host");
  });
});

describe("a schema with the node named", () => {
  it("prefixes the node that declared an inherited key redefined", () => {
    const root = defineEnv({ CAFE_URL: e.url().default("https://cafe.example") });
    expect(() => deriveEnv(() => ({ CAFE_URL: e.string() }), root, "shop/returns")).toThrow(/AM2521 {2}on "shop\/returns": env key CAFE_URL is inherited/);
    expect(deriveEnv(undefined, EMPTY_ENV, "root").own).toEqual([]);
  });
});
