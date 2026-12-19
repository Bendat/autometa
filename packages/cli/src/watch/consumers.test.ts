import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readConsumers, writeConsumers } from "./consumers";

describe("the consumers a watch keeps between runs", () => {
  let dir = "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-consumers-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("reads back what the run before left, empty lists included", async () => {
    await writeConsumers(join(dir, "cache"), { "src/steps/hooks.steps.ts": ["a.feature"], "src/steps/none.steps.ts": [] });

    expect(await readConsumers(join(dir, "cache"))).toEqual({ "src/steps/hooks.steps.ts": ["a.feature"], "src/steps/none.steps.ts": [] });
  });

  it("knows nothing on a first run", async () => {
    expect(await readConsumers(join(dir, "cache"))).toBeUndefined();
  });

  it("knows nothing when the file cannot be read: it is damaged, or from another version", async () => {
    mkdirSync(join(dir, "watch"), { recursive: true });
    writeFileSync(join(dir, "watch", "consumers.json"), "{ not json", "utf8");
    expect(await readConsumers(dir)).toBeUndefined();

    writeFileSync(join(dir, "watch", "consumers.json"), JSON.stringify({ version: 99, files: {} }), "utf8");
    expect(await readConsumers(dir)).toBeUndefined();
  });
});
