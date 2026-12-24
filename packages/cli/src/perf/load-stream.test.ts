import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startLoadStream } from "./load-stream";

describe("a load's Messages stream that cannot be opened", () => {
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "load-stream-"));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it("is warned about with its path written with /", () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // A file where a folder is needed; the name's backslash is a separator wherever it is written.
    writeFileSync(join(dir, "taken"), "");
    const stream = startLoadStream({
      path: "taken/reports\\load.ndjson",
      cwd: dir,
      projectRoot: dir,
      features: [],
      catalogue: { steps: [], hooks: [] },
      environment: "load",
      version: "0.0.0",
    });
    expect(stream).toBeUndefined();
    expect(String(warned.mock.calls[0]?.[0])).toContain('/taken/reports/load.ndjson": ');
  });
});
