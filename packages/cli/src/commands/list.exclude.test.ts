import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { formatListingText, listDocument } from "../listing/listing";
import { listProject } from "./list";

/** `autometa list` with `test.exclude` (D-181): the counts leave the excluded scenarios out, and the listing names it. */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "list-exclude");

const config = (exclude: string): string => `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: [] },${exclude === "" ? "" : `\n    test: { exclude: ${JSON.stringify(exclude)} },`}
  },
});
`;

const FEATURE = `Feature: Tagged

  @smoke
  Scenario: selected
    Given a step

  @smoke @wip
  Scenario: selected and work in progress
    Given a step

  @wip
  Scenario: work in progress
    Given a step

  Scenario: untagged
    Given a step
`;

let base: string;
const project = (exclude: string): string => {
  const root = join(base, `project-${exclude.replace(/\W/gu, "") || "none"}`);
  mkdirSync(join(root, "features"), { recursive: true });
  writeFileSync(join(root, "autometa.config.ts"), config(exclude), "utf8");
  writeFileSync(join(root, "features", "tagged.feature"), FEATURE, "utf8");
  return root;
};

const cleanEnv = (): NodeJS.ProcessEnv => {
  const env = { ...process.env };
  for (const key of ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG", "AUTOMETA_NO_EXCLUDE"]) {
    delete env[key];
  }
  return env;
};

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

describe("listProject with test.exclude", () => {
  it("counts the scenarios the exclusion leaves, whichever --tags selects, and names the exclusion", async () => {
    const { listing } = await listProject({ cwd: project("@wip"), env: cleanEnv(), tags: "@smoke", includeFeatures: true });

    expect(listing.features?.map((entry) => [entry.path, entry.scenarios])).toEqual([["features/tagged.feature", 1]]);
    expect(listing.exclude).toBe("@wip");
    expect(listing.tags).toBe("(@smoke) and not (@wip)");
  });

  it("is alone enough, with no selection", async () => {
    const { listing } = await listProject({ cwd: project("@wip"), env: cleanEnv(), includeFeatures: true });

    expect(listing.features?.map((entry) => entry.scenarios)).toEqual([2]);
  });

  it("is dropped by noExclude, and the shard commands repeat --no-exclude", async () => {
    const { listing } = await listProject({
      cwd: project("@wip"),
      env: cleanEnv(),
      tags: "@smoke",
      noExclude: true,
      includeFeatures: true,
    });

    expect(listing.features?.map((entry) => entry.scenarios)).toEqual([2]);
    expect(listing.exclude).toBeUndefined();
    expect(listing.features?.[0]?.command).toBe("autometa run -t @smoke --no-exclude features/tagged.feature");
  });

  it("is dropped by AUTOMETA_NO_EXCLUDE", async () => {
    const { listing } = await listProject({
      cwd: project("@wip"),
      env: { ...cleanEnv(), AUTOMETA_NO_EXCLUDE: "1" },
      tags: "@smoke",
      includeFeatures: true,
    });

    expect(listing.features?.map((entry) => entry.scenarios)).toEqual([2]);
    expect(listing.exclude).toBeUndefined();
  });

  it("says nothing of an exclusion when there is none", async () => {
    const { listing } = await listProject({ cwd: project(""), env: cleanEnv(), includeFeatures: true });

    expect(listing).not.toHaveProperty("exclude");
    expect(formatListingText(listing)).not.toContain("xcluding");
    expect(listDocument(listing, { version: "1.0.0", selection: { groups: [], modules: [] } })).not.toHaveProperty("exclude");
  });

  it("puts the exclusion in the text after the profile, and in the JSON document", async () => {
    const { listing } = await listProject({ cwd: project("@wip or @slow"), env: cleanEnv() });

    expect(formatListingText(listing).split("\n").slice(0, 2)).toEqual([
      "Profile: default, tags: not (@wip or @slow)",
      "Excluding @wip or @slow (test.exclude)",
    ]);
    expect(listDocument(listing, { version: "1.0.0", selection: { groups: [], modules: [] } })).toMatchObject({
      tags: "not (@wip or @slow)",
      exclude: "@wip or @slow",
    });
  });
});
