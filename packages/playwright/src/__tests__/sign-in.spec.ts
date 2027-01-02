import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { signInFile, writeSavedState } from "../ui/sign-in";

describe("where a role's saved sign-in is written", () => {
  it("names the file by the fixture and the role, so roles configured apart never share a file", () => {
    const one = signInFile("/out", "participants-1", "customer", 0);
    const other = signInFile("/out", "participants-2", "customer", 0);
    expect(one).not.toBe(other);
    expect(one).toMatch(/[/\\]sign-in[/\\]participants-1[/\\]customer-[0-9a-f]{8}\.worker-0\.json$/u);
  });

  it("tells roles apart whose names read the same once made safe for a file name", () => {
    const dotted = signInFile("/out", "participants-1", "staff.admin", 0);
    const spaced = signInFile("/out", "participants-1", "staff admin", 0);
    expect(dotted).not.toBe(spaced);
    expect(dotted).toMatch(/staff-admin-[0-9a-f]{8}\.worker-0\.json$/u);
    expect(spaced).toMatch(/staff-admin-[0-9a-f]{8}\.worker-0\.json$/u);
  });

  it("writes the state whole, through a file beside it that it then renames", async () => {
    const folder = mkdtempSync(join(tmpdir(), "autometa-saved-state-"));
    const file = join(folder, "sign-in", "participants-1", "customer-00000000.worker-0.json");
    const state = { cookies: [{ name: "session", value: "johnny" }], origins: [] };
    await writeSavedState(file, state as never);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(state);
    expect(readdirSync(join(folder, "sign-in", "participants-1"))).toEqual(["customer-00000000.worker-0.json"]);
    await writeSavedState(file, { cookies: [], origins: [] });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ cookies: [], origins: [] });
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });
});
