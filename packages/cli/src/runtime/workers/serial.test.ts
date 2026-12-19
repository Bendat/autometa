import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { parseGherkin } from "@autometa/gherkin";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { carriesTag, matchSerialEntries, SERIAL_TAG } from "./serial";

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

  it("takes a folder and everything under it", async () => {
    const { files, unmatched } = await matchSerialEntries(["src/groups/billing"], root, all());
    expect([...files].sort()).toEqual([feature("src/groups/billing/charges.feature"), feature("src/groups/billing/deep/refunds.feature")]);
    expect(unmatched).toEqual([]);
  });

  it("takes a folder written with a trailing slash or a leading ./", async () => {
    expect([...(await matchSerialEntries(["src/groups/billing/"], root, all())).files]).toHaveLength(2);
    expect([...(await matchSerialEntries(["./src/groups/billing"], root, all())).files]).toHaveLength(2);
  });

  it("takes every file for an entry that is the project root", async () => {
    for (const entry of ["./", ".", "././"]) {
      const { files, unmatched } = await matchSerialEntries([entry], root, all());
      expect(files.size).toBe(5);
      expect(unmatched).toEqual([]);
    }
  });

  it("refuses a blank entry with AM1029 before it makes a pattern", async () => {
    for (const entry of ["", "  ", "/"]) {
      await expect(matchSerialEntries(["src/groups/menu", entry], root, all())).rejects.toMatchObject({ code: "AM1029", exitCode: 2 });
    }
  });

  it("takes one file", async () => {
    const { files } = await matchSerialEntries(["src/groups/menu/menu.feature"], root, all());
    expect([...files]).toEqual([feature("src/groups/menu/menu.feature")]);
  });

  it("takes the files a glob matches, and the folders it matches with what is under them", async () => {
    const byFile = await matchSerialEntries(["src/groups/*/till-*.feature"], root, all());
    expect([...byFile.files]).toEqual([feature("src/groups/orders/till-count.feature")]);
    const byFolder = await matchSerialEntries(["src/groups/*"], root, all());
    expect(byFolder.files.size).toBe(5);
  });

  it("joins the entries, and names each entry that matches no feature file", async () => {
    const { files, unmatched } = await matchSerialEntries(["src/groups/menu", "src/nowhere", "src/groups/orders/*.nothing"], root, all());
    expect([...files]).toEqual([feature("src/groups/menu/menu.feature")]);
    expect(unmatched).toEqual(["src/nowhere", "src/groups/orders/*.nothing"]);
  });

  it("does not count a file that is not one of the feature files it was given", async () => {
    const { files, unmatched } = await matchSerialEntries(["src/groups/notes"], root, all());
    expect(files.size).toBe(0);
    expect(unmatched).toEqual(["src/groups/notes"]);
  });

  it("does nothing for an empty list", async () => {
    expect(await matchSerialEntries([], root, all())).toEqual({ files: new Set(), unmatched: [] });
  });
});
