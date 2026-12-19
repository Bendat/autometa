import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { startRunChild } from "./child-process";
import { WATCH_SESSION_ENV } from "./protocol";

describe("startRunChild", () => {
  let dir = "";
  let entry = "";
  let out = "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-child-"));
    out = join(dir, "seen.json");
    entry = join(dir, "entry.cjs");
    writeFileSync(
      entry,
      `exports.runCli = () => require("node:fs").writeFileSync(${JSON.stringify(out)}, JSON.stringify({ session: process.env.${WATCH_SESSION_ENV} ?? null }));\n`,
      "utf8"
    );
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("hands the run the session of its watch in the environment", async () => {
    const run = startRunChild({ argv: ["run"], cwd: dir, entry, session: "k3j9x0a", env: {} });

    await run({ all: true }).done;

    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({ session: "k3j9x0a" });
  });

  it("hands a run nothing when it has no session", async () => {
    const run = startRunChild({ argv: ["run"], cwd: dir, entry, env: {} });

    await run({ all: true }).done;

    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({ session: null });
  });
});
