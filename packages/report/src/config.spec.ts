import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fixturePath } from "./__tests__/helpers.js";
import { readReportAccent, readReportSettings } from "./config.js";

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

describe("readReportSettings: reporting.report.panels in the project's config", () => {
  it("reads the panels as absolute paths, relative to the config's folder and not the working folder", async () => {
    const folder = project("config-panels");
    // Found from the folder itself, and named from another one: the same absolute path.
    const settings = await readReportSettings({ cwd: folder, env });
    expect(settings.panels).toEqual([resolve(folder, "report/owners.panel.mjs")]);
    expect(settings.accent).toBe("blue");
    const named = await readReportSettings({
      cwd: project("."),
      config: "config-panels/autometa.config.ts",
      env,
    });
    expect(named.panels).toEqual(settings.panels);
  });

  it("takes the whole list of the profile that is asked for", async () => {
    const folder = project("config-panels");
    const settings = await readReportSettings({
      cwd: folder,
      environment: "nightly",
      env,
    });
    expect(settings.panels).toEqual([
      resolve(folder, "report/nightly.panel.mjs"),
      resolve(folder, "../shared/extra.panel.mjs"),
    ]);
  });

  it("has no panels when the config names none, and when there is no config", async () => {
    expect((await readReportSettings({ cwd: project("config-orange"), env })).panels).toEqual([]);
    expect(await readReportSettings({ cwd: empty, env })).toEqual({ panels: [] });
  });
});
