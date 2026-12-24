import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { startRunChild } from "./child-process";
import { WATCH_SESSION_ENV } from "./protocol";

/**
 * The entry a run starts through. Its code is a constant: it is given where to write, and which variable holds the session, by
 * the environment of the run, so no value of the test is built into code.
 */
const RUN_ENTRY = [
  "exports.runCli = () => {",
  "  const session = process.env[process.env.AUTOMETA_TEST_SESSION_ENV] ?? null;",
  '  require("node:fs").writeFileSync(process.env.AUTOMETA_TEST_OUT, JSON.stringify({ session, boot: process.execArgv[1] }));',
  "};",
  "",
].join("\n");

describe("startRunChild", () => {
  let dir = "";
  let entry = "";
  let out = "";
  let runEnv: NodeJS.ProcessEnv = {};

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-child-"));
    out = join(dir, "seen.json");
    entry = join(dir, "entry.cjs");
    runEnv = { AUTOMETA_TEST_OUT: out, AUTOMETA_TEST_SESSION_ENV: WATCH_SESSION_ENV };
    writeFileSync(entry, RUN_ENTRY, "utf8");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("hands the run the session of its watch in the environment", async () => {
    const run = startRunChild({ argv: ["run"], cwd: dir, entry, session: "k3j9x0a", env: runEnv });

    await run({ all: true }).done;

    expect(JSON.parse(readFileSync(out, "utf8"))).toMatchObject({ session: "k3j9x0a" });
  });

  it("hands a run nothing when it has no session", async () => {
    const run = startRunChild({ argv: ["run"], cwd: dir, entry, env: runEnv });

    await run({ all: true }).done;

    expect(JSON.parse(readFileSync(out, "utf8"))).toMatchObject({ session: null });
  });

  it("keeps a hostile entry path inside its literal in the code it starts the run with", async () => {
    // Windows refuses `<` and `"` in a name.
    const folder = join(dir, process.platform === "win32" ? "a\u2028b\u2029c" : `a<b\u2028c\u2029d"'\`\${x}`);
    mkdirSync(folder);
    const hostile = join(folder, "entry.cjs");
    writeFileSync(hostile, RUN_ENTRY, "utf8");

    await startRunChild({ argv: ["run"], cwd: dir, entry: hostile, env: runEnv })({ all: true }).done;

    const { boot } = JSON.parse(readFileSync(out, "utf8")) as { boot: string };
    expect(boot).not.toMatch(/[<\u2028\u2029]/u);
    expect(JSON.parse(boot.slice("require(".length, boot.indexOf(").runCli(")))).toBe(hostile);
  });
});
