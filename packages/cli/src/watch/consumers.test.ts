import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  newWatchSession,
  readConsumers,
  readImports,
  removeStaleWatchSessions,
  removeWatchSession,
  writeConsumers,
  writeImports,
} from "./consumers";
import { readWatchSession, WATCH_SESSION_ENV } from "./protocol";

describe("the consumers a watch keeps between runs", () => {
  let dir = "";
  const session = "abc123";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-consumers-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("reads back what the run before left, empty lists included", async () => {
    await writeConsumers(join(dir, "cache"), session, { "src/steps/hooks.steps.ts": ["a.feature"], "src/steps/none.steps.ts": [] });

    expect(await readConsumers(join(dir, "cache"), session)).toEqual({ "src/steps/hooks.steps.ts": ["a.feature"], "src/steps/none.steps.ts": [] });
  });

  it("keeps the record in the cache folder, in a folder of the watch's own", async () => {
    await writeConsumers(dir, session, { "a.steps.ts": [] });

    expect(existsSync(join(dir, "watch", session, "consumers.json"))).toBe(true);
  });

  it("keeps two watches of one project apart: each has its own record", async () => {
    await writeConsumers(dir, "first", { "a.steps.ts": ["one.feature"] });
    await writeConsumers(dir, "second", { "a.steps.ts": ["two.feature"] });

    expect(await readConsumers(dir, "first")).toEqual({ "a.steps.ts": ["one.feature"] });
    expect(await readConsumers(dir, "second")).toEqual({ "a.steps.ts": ["two.feature"] });
  });

  it("writes the record whole or not at all: no temporary file is left beside it", async () => {
    await writeConsumers(dir, session, { "a.steps.ts": ["one.feature"] });
    await writeConsumers(dir, session, { "a.steps.ts": ["two.feature"] });

    expect(readdirSync(join(dir, "watch", session))).toEqual(["consumers.json"]);
    expect(await readConsumers(dir, session)).toEqual({ "a.steps.ts": ["two.feature"] });
  });

  it("knows nothing on a first run", async () => {
    expect(await readConsumers(join(dir, "cache"), session)).toBeUndefined();
  });

  it("knows nothing, and writes nothing, for a run that is not part of a watch", async () => {
    await writeConsumers(dir, undefined, { "a.steps.ts": ["one.feature"] });

    expect(existsSync(join(dir, "watch"))).toBe(false);
    expect(await readConsumers(dir, undefined)).toBeUndefined();
  });

  it("knows nothing when the file cannot be read: it is damaged, or from another version", async () => {
    mkdirSync(join(dir, "watch", session), { recursive: true });
    writeFileSync(join(dir, "watch", session, "consumers.json"), "{ not json", "utf8");
    expect(await readConsumers(dir, session)).toBeUndefined();

    writeFileSync(join(dir, "watch", session, "consumers.json"), JSON.stringify({ version: 99, files: {} }), "utf8");
    expect(await readConsumers(dir, session)).toBeUndefined();
  });

  it("never lets a session id leave the watch folder", async () => {
    await writeConsumers(dir, "../../escape", { "a.steps.ts": [] });

    expect(existsSync(join(dir, "watch"))).toBe(false);
    expect(await readConsumers(dir, "../../escape")).toBeUndefined();
  });
});

describe("the imports a watch keeps between runs", () => {
  let dir = "";
  const session = "abc123";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-imports-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("reads back what the run before left", async () => {
    await writeImports(join(dir, "cache"), session, { "src/steps/bills.steps.ts": ["src/helpers/hooks.ts"] });

    expect(await readImports(join(dir, "cache"), session)).toEqual({ "src/steps/bills.steps.ts": ["src/helpers/hooks.ts"] });
  });

  it("keeps the record beside the consumers, in the same folder, written whole or not at all", async () => {
    await writeConsumers(dir, session, { "a.steps.ts": [] });
    await writeImports(dir, session, { "a.steps.ts": ["b.ts"] });
    await writeImports(dir, session, { "a.steps.ts": ["c.ts"] });

    expect(readdirSync(join(dir, "watch", session)).sort()).toEqual(["consumers.json", "imports.json"]);
    expect(await readImports(dir, session)).toEqual({ "a.steps.ts": ["c.ts"] });
    expect(await readConsumers(dir, session)).toEqual({ "a.steps.ts": [] });
  });

  it("knows nothing on a first run, for a run outside a watch, or when the file is damaged or from another version", async () => {
    expect(await readImports(dir, session)).toBeUndefined();

    await writeImports(dir, undefined, { "a.ts": ["b.ts"] });
    expect(existsSync(join(dir, "watch"))).toBe(false);
    expect(await readImports(dir, undefined)).toBeUndefined();

    mkdirSync(join(dir, "watch", session), { recursive: true });
    writeFileSync(join(dir, "watch", session, "imports.json"), "{ not json", "utf8");
    expect(await readImports(dir, session)).toBeUndefined();
    writeFileSync(join(dir, "watch", session, "imports.json"), JSON.stringify({ version: 99, edges: {} }), "utf8");
    expect(await readImports(dir, session)).toBeUndefined();
  });

  it("goes with the session: removing the session removes it", async () => {
    await writeImports(dir, session, { "a.ts": ["b.ts"] });
    await removeWatchSession(dir, session);

    expect(await readImports(dir, session)).toBeUndefined();
  });
});

describe("the session of a watch", () => {
  let dir = "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-session-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("is a different random base36 id for each watch", () => {
    const ids = new Set(Array.from({ length: 50 }, () => newWatchSession()));

    expect(ids.size).toBe(50);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-z]{6,20}$/u);
    }
  });

  it("is read from the environment a run was started in, and only when it is well formed", () => {
    expect(readWatchSession({ [WATCH_SESSION_ENV]: "k3j9x0a" })).toBe("k3j9x0a");
    expect(readWatchSession({})).toBeUndefined();
    expect(readWatchSession({ [WATCH_SESSION_ENV]: "" })).toBeUndefined();
    expect(readWatchSession({ [WATCH_SESSION_ENV]: "../x" })).toBeUndefined();
  });

  it("is removed, with its record, when the watch ends; another watch's folder stays", async () => {
    await writeConsumers(dir, "mine", { "a.steps.ts": [] });
    await writeConsumers(dir, "theirs", { "a.steps.ts": [] });

    await removeWatchSession(dir, "mine");

    expect(existsSync(join(dir, "watch", "mine"))).toBe(false);
    expect(existsSync(join(dir, "watch", "theirs", "consumers.json"))).toBe(true);
  });

  it("is removed without complaint when it was never made", async () => {
    await expect(removeWatchSession(dir, "never")).resolves.toBeUndefined();
  });

  it("is left behind by a watch that was killed, and removed by the next watch once it is a day old", async () => {
    const now = Date.parse("2026-12-19T12:00:00Z");
    const age = (name: string, hours: number): void => {
      const when = new Date(now - hours * 3_600_000);
      utimesSync(join(dir, "watch", name), when, when);
    };
    await writeConsumers(dir, "stale", { "a.steps.ts": [] });
    await writeConsumers(dir, "fresh", { "a.steps.ts": [] });
    age("stale", 25);
    age("fresh", 2);

    await removeStaleWatchSessions(dir, now);

    expect(existsSync(join(dir, "watch", "stale"))).toBe(false);
    expect(existsSync(join(dir, "watch", "fresh"))).toBe(true);
  });

  it("has nothing to remove when no watch ever ran", async () => {
    await expect(removeStaleWatchSessions(join(dir, "cache"), Date.now())).resolves.toBeUndefined();
  });
});
