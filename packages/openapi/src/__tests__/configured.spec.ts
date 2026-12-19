import { readFileSync } from "node:fs";

import { beforeAll, describe, expect, it } from "vitest";

import { AM4411, AM4401, SpecError, loadConfiguredSpec, loadSpec, selectConfiguredSpecs } from "../index";

import { fixture, useTempFiles } from "./helpers";

const write = useTempFiles();

beforeAll(async () => {
  await loadSpec(fixture("docs/cafe.yaml"));
}, 120_000);

const cafe = readFileSync(fixture("docs/cafe.yaml"), "utf8");
const SPECS = { cafe: { source: "specs/cafe.yaml" }, "cafe-lenient": { source: "specs/cafe.yaml", validate: "warn" as const } };

const thrown = (run: () => unknown): SpecError => {
  try {
    run();
  } catch (error) {
    if (error instanceof SpecError) return error;
    throw error;
  }
  throw new Error("expected a SpecError");
};

describe("selectConfiguredSpecs: the one place a spec name is resolved against the config", () => {
  it("is every configured name when none is asked for, and the asked-for ones in config order otherwise", () => {
    expect(selectConfiguredSpecs(SPECS)).toEqual(["cafe", "cafe-lenient"]);
    expect(selectConfiguredSpecs(SPECS, ["cafe-lenient", "cafe"])).toEqual(["cafe", "cafe-lenient"]);
  });

  it("refuses a name the config does not have with AM4411, naming the ones it has", () => {
    const error = thrown(() => selectConfiguredSpecs(SPECS, ["cafee"]));
    expect(error.diagnostics.map((entry) => entry.code)).toEqual([AM4411]);
    expect(error.diagnostics[0]?.message).toBe('No OpenAPI spec named "cafee" in the config. Configured: cafe, cafe-lenient.');
  });

  it("refuses a config with no specs with AM4411 and says how to add one", () => {
    const error = thrown(() => selectConfiguredSpecs({}));
    expect(error.diagnostics[0]?.code).toBe(AM4411);
    expect(error.diagnostics[0]?.message).toMatch(/^No OpenAPI specs are configured\. Add `openapi: \{ specs:/u);
  });
});

describe("loadConfiguredSpec", () => {
  it("loads the file the name's source gives, relative to the project root, under that name", async () => {
    const root = write({ "specs/cafe.yaml": cafe });
    const spec = await loadConfiguredSpec(SPECS, "cafe", root);
    expect(spec.name).toBe("cafe");
    expect(spec.source).toBe("specs/cafe.yaml");
    expect(spec.operations.length).toBeGreaterThan(0);
  });

  it("gives the hash `autometa coverage openapi` matches recorded calls on: the one loadSpec gives the same file", async () => {
    const root = write({ "specs/cafe.yaml": cafe });
    const named = await loadConfiguredSpec(SPECS, "cafe", root);
    const direct = await loadSpec("specs/cafe.yaml", { name: "cafe", cwd: root });
    expect(named.hash).toBe(direct.hash);
  });

  it("refuses an unknown name as selectConfiguredSpecs does", async () => {
    const root = write({ "specs/cafe.yaml": cafe });
    await expect(loadConfiguredSpec(SPECS, "nope", root)).rejects.toMatchObject({ diagnostics: [{ code: AM4411 }] });
  });

  it("reports a source that is not there as the loader does (AM4401), not as a name problem", async () => {
    const root = write({ "other.txt": "x" });
    await expect(loadConfiguredSpec(SPECS, "cafe", root)).rejects.toMatchObject({ diagnostics: [{ code: AM4401 }] });
  });
});
