import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fixturePath } from "./__tests__/helpers.js";
import { readReportAccent } from "./config.js";

const env = {} as NodeJS.ProcessEnv;
const project = (name: string): string => fixturePath(name);

let empty: string;
beforeAll(async () => {
  empty = await mkdtemp(join(tmpdir(), "autometa-report-config-"));
});
afterAll(async () => {
  await rm(empty, { recursive: true, force: true });
});

describe("readReportAccent: reporting.report.accent in the project's config", () => {
  it("finds the config from the working folder and reads the accent", async () => {
    expect(await readReportAccent({ cwd: project("config-orange"), env })).toBe(
      "orange"
    );
  });

  it("reads the accent under the profile that is asked for, and keeps the default's when the profile has none", async () => {
    const cwd = project("config-orange");
    expect(await readReportAccent({ cwd, environment: "nightly", env })).toBe(
      "plum"
    );
    expect(await readReportAccent({ cwd, environment: "quiet", env })).toBe(
      "orange"
    );
  });

  it("takes an explicit config file, relative to the working folder", async () => {
    expect(
      await readReportAccent({
        cwd: project("."),
        config: "config-orange/autometa.config.ts",
        env,
      })
    ).toBe("orange");
  });

  it("is undefined when the config does not set one, and when there is no config at all", async () => {
    expect(
      await readReportAccent({ cwd: project("config-none"), env })
    ).toBeUndefined();
    expect(await readReportAccent({ cwd: empty, env })).toBeUndefined();
  });

  it("fails with AM1001 when a named config is missing", async () => {
    await expect(
      readReportAccent({ cwd: empty, config: "nope.config.ts", env })
    ).rejects.toMatchObject({ code: "AM1001" });
  });

  it("fails with the config's own error, which lists the accents, for an unknown one", async () => {
    await expect(
      readReportAccent({ cwd: project("config-bad"), env })
    ).rejects.toThrowError(/indigo.*blue.*cyan.*ink.*plum.*magenta.*orange/s);
  });
});
