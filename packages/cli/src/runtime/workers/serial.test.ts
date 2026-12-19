import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { parseGherkin } from "@autometa/gherkin";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ProjectModel } from "@autometa/project";

import { carriesTag, matchSerialEntries, SERIAL_TAG, serialFindings } from "./serial";

const parse = (text: string) => parseGherkin(text);

describe("carriesTag: a tag written anywhere in a feature file (D-146 item 1)", () => {
  it("names the tag with its @", () => {
    expect(SERIAL_TAG).toBe("@serial");
  });

  it("finds it on the feature", () => {
    expect(carriesTag(parse("@serial\nFeature: Till\n\n  Scenario: Count\n    Given a till\n"), SERIAL_TAG)).toBe(true);
  });

  it("finds it on one scenario of many", () => {
    const feature = parse("Feature: Till\n\n  Scenario: Count\n    Given a till\n\n  @serial\n  Scenario: Clear\n    Given a till\n");
    expect(carriesTag(feature, SERIAL_TAG)).toBe(true);
  });

  it("finds it on a rule", () => {
    const feature = parse("Feature: Till\n\n  @serial\n  Rule: Clearing\n    Scenario: Clear\n      Given a till\n");
    expect(carriesTag(feature, SERIAL_TAG)).toBe(true);
  });

  it("finds it on a scenario inside a rule", () => {
    const feature = parse("Feature: Till\n\n  Rule: Clearing\n    @serial\n    Scenario: Clear\n      Given a till\n");
    expect(carriesTag(feature, SERIAL_TAG)).toBe(true);
  });

  it("finds it on an outline", () => {
    const feature = parse("Feature: Till\n\n  @serial\n  Scenario Outline: Clear <till>\n    Given a <till>\n\n    Examples:\n      | till |\n      | one  |\n");
    expect(carriesTag(feature, SERIAL_TAG)).toBe(true);
  });

  it("finds it on an Examples block", () => {
    const feature = parse(
      "Feature: Till\n\n  Scenario Outline: Clear <till>\n    Given a <till>\n\n    Examples:\n      | till |\n      | one  |\n\n    @serial\n    Examples: Shared\n      | till |\n      | two  |\n"
    );
    expect(carriesTag(feature, SERIAL_TAG)).toBe(true);
  });

  it("does not find a tag that only starts with it, or one in a step or a name", () => {
    const feature = parse(
      "@serialised @serial:x\nFeature: serial @serial\n\n  @parallel\n  Scenario: Count @serial\n    Given a till tagged @serial\n"
    );
    expect(carriesTag(feature, SERIAL_TAG)).toBe(false);
  });

  it("is case-sensitive, as tags are", () => {
    expect(carriesTag(parse("@Serial\nFeature: Till\n\n  Scenario: Count\n    Given a till\n"), SERIAL_TAG)).toBe(false);
  });

  it("finds no tag in a feature without any", () => {
    expect(carriesTag(parse("Feature: Till\n\n  Scenario: Count\n    Given a till\n"), SERIAL_TAG)).toBe(false);
  });
});

describe("matchSerialEntries: which feature files a test.serial list takes out (D-146 item 1)", () => {
  let root = "";
  const feature = (rel: string): string => join(root, ...rel.split("/"));
  const all = (): string[] =>
    [
      "src/groups/billing/charges.feature",
      "src/groups/billing/deep/refunds.feature",
      "src/groups/orders/orders.feature",
      "src/groups/orders/till-count.feature",
      "src/groups/menu/menu.feature",
    ].map(feature);

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "serial-match-"));
    for (const rel of [...all().map((file) => file.slice(root.length + 1)), "src/groups/notes/readme.txt"]) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), "Feature: x\n", "utf8");
    }
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("takes a folder and everything under it", () => {
    const { files, unmatched } = matchSerialEntries(["src/groups/billing"], root, all());
    expect([...files].sort()).toEqual([feature("src/groups/billing/charges.feature"), feature("src/groups/billing/deep/refunds.feature")]);
    expect(unmatched).toEqual([]);
  });

  it("takes a folder written with a trailing slash or a leading ./", () => {
    expect([...(matchSerialEntries(["src/groups/billing/"], root, all())).files]).toHaveLength(2);
    expect([...(matchSerialEntries(["./src/groups/billing"], root, all())).files]).toHaveLength(2);
  });

  it("takes every file for an entry that is the project root", () => {
    for (const entry of ["./", ".", "././"]) {
      const { files, unmatched } = matchSerialEntries([entry], root, all());
      expect(files.size).toBe(5);
      expect(unmatched).toEqual([]);
    }
  });

  it("refuses a blank entry with AM1029 before it makes a pattern", () => {
    for (const entry of ["", "  ", "/"]) {
      expect(() => matchSerialEntries(["src/groups/menu", entry], root, all())).toThrow(expect.objectContaining({ code: "AM1029", exitCode: 2 }));
    }
  });

  it("takes one file", () => {
    const { files } = matchSerialEntries(["src/groups/menu/menu.feature"], root, all());
    expect([...files]).toEqual([feature("src/groups/menu/menu.feature")]);
  });

  it("takes the files a glob matches, and the folders it matches with what is under them", () => {
    const byFile = matchSerialEntries(["src/groups/*/till-*.feature"], root, all());
    expect([...byFile.files]).toEqual([feature("src/groups/orders/till-count.feature")]);
    const byFolder = matchSerialEntries(["src/groups/*"], root, all());
    expect(byFolder.files.size).toBe(5);
  });

  it("joins the entries, and names each entry that matches no feature file", () => {
    const { files, unmatched } = matchSerialEntries(["src/groups/menu", "src/nowhere", "src/groups/orders/*.nothing"], root, all());
    expect([...files]).toEqual([feature("src/groups/menu/menu.feature")]);
    expect(unmatched).toEqual(["src/nowhere", "src/groups/orders/*.nothing"]);
  });

  it("does not count a file that is not one of the feature files it was given", () => {
    const { files, unmatched } = matchSerialEntries(["src/groups/notes"], root, all());
    expect(files.size).toBe(0);
    expect(unmatched).toEqual(["src/groups/notes"]);
  });

  it("does nothing for an empty list", () => {
    expect(matchSerialEntries([], root, all())).toEqual({ files: new Set(), unmatched: [] });
  });
});

describe("matchSerialEntries: feature files under a hidden folder (D-146 item 1)", () => {
  const root = join(tmpdir(), "serial-hidden-root");
  const hidden = join(root, ".specs", "features", "closing.feature");
  const visible = join(root, "features", "espresso.feature");
  const both = [hidden, visible];

  it("covers a hidden folder and a visible one with the project root", () => {
    const { files, unmatched } = matchSerialEntries(["."], root, both);
    expect([...files].sort()).toEqual([hidden, visible].sort());
    expect(unmatched).toEqual([]);
  });

  it("covers the files of a hidden folder named as a folder", () => {
    const { files, unmatched } = matchSerialEntries([".specs/features"], root, both);
    expect([...files]).toEqual([hidden]);
    expect(unmatched).toEqual([]);
  });

  it("covers the files a glob matches under a hidden folder, with or without a dot in the pattern", () => {
    for (const entry of ["**/*.feature", ".specs/**/*.feature", "*/features/*.feature"]) {
      const { files, unmatched } = matchSerialEntries([entry], root, both);
      expect(files.has(hidden)).toBe(true);
      expect(unmatched).toEqual([]);
    }
  });

  it("covers only the visible folder when it is the one named", () => {
    const { files } = matchSerialEntries(["features"], root, both);
    expect([...files]).toEqual([visible]);
  });

  it("matches the feature list it was given and not the disk: a folder that does not exist covers what the run has", () => {
    // The directory does not exist: the run's list is the only thing consulted.
    const { files } = matchSerialEntries([".specs"], root, both);
    expect([...files]).toEqual([hidden]);
  });

  it("still names an entry that covers none of the run's features (AM1027)", () => {
    const { files, unmatched } = matchSerialEntries([".specs", ".hidden", "features/*.nothing"], root, both);
    expect([...files]).toEqual([hidden]);
    expect(unmatched).toEqual([".hidden", "features/*.nothing"]);
  });
});


describe("matchSerialEntries: feature files outside the project root (D-146 item 1)", () => {
  const root = join(tmpdir(), "serial-outside-root", "app");
  const shared = join(root, "..", "shared", "features", "login.feature");
  const sharedDeep = join(root, "..", "shared", "features", "deep", "logout.feature");
  const own = join(root, "features", "espresso.feature");
  const all = [shared, sharedDeep, own];

  it("covers a feature outside the project root with an entry that starts with ../", () => {
    const { files, unmatched } = matchSerialEntries(["../shared/features"], root, all);
    expect([...files].sort()).toEqual([shared, sharedDeep].sort());
    expect(unmatched).toEqual([]);
  });

  it("covers one outside file named exactly, and a glob over the outside folder", () => {
    expect([...matchSerialEntries(["../shared/features/login.feature"], root, all).files]).toEqual([shared]);
    expect([...matchSerialEntries(["../shared/features/*.feature"], root, all).files]).toEqual([shared]);
    expect([...matchSerialEntries(["../shared/**/*.feature"], root, all).files].sort()).toEqual([shared, sharedDeep].sort());
  });

  it("keeps the project's own features covered beside an outside entry", () => {
    const { files } = matchSerialEntries(["features", "../shared/features/deep"], root, all);
    expect([...files].sort()).toEqual([own, sharedDeep].sort());
  });

  it("covers an outside feature with the project root entry, as it covers the rest of the run's features", () => {
    const { files, unmatched } = matchSerialEntries(["."], root, all);
    expect(files.size).toBe(3);
    expect(unmatched).toEqual([]);
  });

  it("still names an entry that matches nothing, outside the root or not (AM1027)", () => {
    const { files, unmatched } = matchSerialEntries(["../shared/nowhere", "../elsewhere/features", "features"], root, all);
    expect([...files]).toEqual([own]);
    expect(unmatched).toEqual(["../shared/nowhere", "../elsewhere/features"]);
  });
});

describe("serialFindings: entries that reach outside the project root (AM1027)", () => {
  const root = join(tmpdir(), "serial-findings-root", "app");
  const model = (serial: string[]): ProjectModel =>
    ({
      config: { data: { test: { serial } }, path: join(root, "autometa.config.ts") },
      features: [{ uri: "../shared/features/login.feature" }, { uri: "features/espresso.feature" }],
    }) as unknown as ProjectModel;

  it("does not warn about an entry that names a feature outside the root", () => {
    expect(serialFindings(model(["../shared/features"]), root)).toEqual([]);
  });

  it("warns about an entry outside the root that matches nothing, with its index", () => {
    const findings = serialFindings(model(["features", "../shared/nowhere"]), root);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ code: "AM1027", severity: "warning", entry: 1 });
  });
});
