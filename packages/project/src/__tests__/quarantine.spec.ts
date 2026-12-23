import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { parseGherkin } from "@autometa/gherkin";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { featureInputFor, loadProject, loadProjectSync, resolveLoadedProject } from "../load";
import { ProjectError } from "../diagnostics";
import {
  QUARANTINE_FILE,
  idsOf,
  matchQuarantine,
  parseQuarantine,
  planProject,
  quarantineFindings,
  resolveProject,
  utcDay,
  type ProjectInput,
  type QuarantineEntry,
  type QuarantineScenario,
} from "../pure";

const TODAY = "2026-12-13";

/** The example file of D-128. */
const EXAMPLE = {
  version: 1,
  entries: [
    {
      feature: "features/checkout/refunds.feature",
      scenario: "Refund a split payment",
      reason: "The refund service answers 500 for split payments",
      owner: "payments-team",
      since: "2026-12-13",
      expires: "2027-01-31",
      issue: "https://tracker.example.test/PAY-123",
    },
    {
      feature: "features/checkout/pay.feature",
      rule: "Vouchers",
      scenario: "Pay with <method>",
      example: { method: "voucher" },
      reason: "Voucher balance is not updated",
      owner: "ana",
      since: "2026-12-10",
    },
    { id: "checkout-17", reason: "Rounding differs on staging", owner: "payments-team", since: "2026-12-01" },
  ],
};

const parse = (value: unknown, today = TODAY) => parseQuarantine(typeof value === "string" ? value : JSON.stringify(value), { today });
const entry = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  feature: "features/a.feature",
  scenario: "One",
  reason: "r",
  owner: "o",
  since: "2026-12-01",
  ...extra,
});
const file = (...entries: unknown[]) => ({ version: 1, entries });

describe("parseQuarantine (AM7001)", () => {
  it("accepts the example file, with the keys as written and the entries in order", () => {
    const parsed = parse({ $schema: "https://example.test/quarantine.json", ...EXAMPLE });
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.entries).toEqual(EXAMPLE.entries);
  });

  it("accepts an empty file", () => {
    expect(parse(file()).entries).toEqual([]);
    expect(parse(file()).diagnostics).toEqual([]);
  });

  it("refuses text that is not JSON", () => {
    const { diagnostics, entries } = parse("{ nope");
    expect(entries).toEqual([]);
    expect(diagnostics).toEqual([expect.objectContaining({ code: "AM7001", severity: "error", file: QUARANTINE_FILE })]);
    expect(diagnostics[0]?.message).toContain("not valid JSON");
    expect(diagnostics[0]?.entry).toBeUndefined();
  });

  it.each([
    ["an array", "[]", /JSON object/u],
    ["a missing version", JSON.stringify({ entries: [] }), /"version" must be 1/u],
    ["another version", JSON.stringify({ version: 2, entries: [] }), /"version" must be 1/u],
    ["no entries", JSON.stringify({ version: 1 }), /"entries" must be an array/u],
    ["entries that are not an array", JSON.stringify({ version: 1, entries: {} }), /"entries" must be an array/u],
    ["an unknown top-level key", JSON.stringify({ version: 1, entries: [], extra: true }), /Unknown key "extra"/u],
  ])("refuses a file with %s", (_name, text, message) => {
    const { diagnostics } = parse(text);
    expect(diagnostics.map((entry) => entry.code)).toEqual(["AM7001"]);
    expect(diagnostics[0]?.message).toMatch(message);
  });

  it.each([
    ["an entry that is not an object", "nope", /must be an object/u],
    ["an unknown key", entry({ mode: "skip" }), /Unknown key "mode"/u],
    ["a missing reason", { ...entry(), reason: undefined }, /"reason" is required/u],
    ["a missing owner", { ...entry(), owner: undefined }, /"owner" is required/u],
    ["a missing since", { ...entry(), since: undefined }, /"since" is required/u],
    ["an empty reason", entry({ reason: " " }), /"reason" must be a non-empty string/u],
    ["a since that is not a date", entry({ since: "yesterday" }), /"since" must be a date written YYYY-MM-DD/u],
    ["a date that does not exist", entry({ since: "2026-02-30" }), /"since" must be a date written YYYY-MM-DD/u],
    ["an expires that is not a date", entry({ expires: "2027-1-5" }), /"expires" must be a date/u],
    ["an expires before since", entry({ since: "2026-12-10", expires: "2026-12-09" }), /"expires" \(2026-12-09\) is before "since"/u],
    ["a since in the future", entry({ since: "2026-12-14" }), /after today \(2026-12-13\)/u],
    ["both id and feature", entry({ id: "x" }), /"id", or by "feature" and "scenario"/u],
    ["both id and scenario", { id: "x", scenario: "One", reason: "r", owner: "o", since: "2026-12-01" }, /not both/u],
    ["no scenario named", { reason: "r", owner: "o", since: "2026-12-01" }, /must name its scenario/u],
    ["a feature without a scenario", { feature: "features/a.feature", reason: "r", owner: "o", since: "2026-12-01" }, /go together/u],
    ["a rule alone", { rule: "R", reason: "r", owner: "o", since: "2026-12-01" }, /"rule" goes with/u],
    ["an example that is not strings", entry({ example: { n: 1 } }), /"example" must be an object of strings/u],
    ["an empty example", entry({ example: {} }), /"example" must be an object of strings/u],
    ["an issue that is not a string", entry({ issue: 12 }), /"issue" must be a non-empty string/u],
  ])("refuses %s, naming the entry's index", (_name, bad, message) => {
    const { diagnostics, entries } = parse(file(entry(), bad));
    expect(entries).toEqual([]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ code: "AM7001", severity: "error", file: QUARANTINE_FILE, entry: 1 });
    expect(diagnostics[0]?.message).toMatch(message);
    expect(diagnostics[0]?.message).toContain("entries[1]");
  });

  it("reports every finding of a file at once", () => {
    const { diagnostics } = parse(file(entry({ since: "soon" }), entry(), entry({ reason: undefined })));
    expect(diagnostics.map((entry) => entry.entry)).toEqual([0, 2]);
  });

  it("holds an entry through its expires day: since may be today, and expires may be today", () => {
    expect(parse(file(entry({ since: TODAY, expires: TODAY }))).diagnostics).toEqual([]);
  });

  it("reads the UTC day of an instant", () => {
    expect(utcDay(new Date("2026-12-13T23:59:59.999Z"))).toBe("2026-12-13");
    expect(utcDay(new Date("2026-12-14T00:00:00.000Z"))).toBe("2026-12-14");
  });
});

const scenario = (extra: Partial<QuarantineScenario> & Pick<QuarantineScenario, "uri" | "name">): QuarantineScenario => ({
  line: 3,
  kind: "scenario",
  ids: [],
  ...extra,
});

const asEntries = (value: Record<string, unknown>[]): QuarantineEntry[] => value as unknown as QuarantineEntry[];

const SCENARIOS: QuarantineScenario[] = [
  scenario({ uri: "features/checkout/refunds.feature", name: "Refund a split payment", line: 4 }),
  scenario({ uri: "features/checkout/refunds.feature", name: "Refund in full", line: 9, ids: ["checkout-17"] }),
  scenario({
    uri: "features/checkout/pay.feature",
    name: "Pay with <method>",
    line: 8,
    kind: "outline",
    rule: "Vouchers",
    rows: [{ method: "voucher" }, { method: "card" }, { method: "voucher" }],
  }),
  scenario({
    uri: "features/checkout/pay.feature",
    name: "Pay with <method>",
    line: 20,
    kind: "outline",
    rule: "Cards",
    rows: [{ method: "voucher" }, { method: "card" }],
  }),
  scenario({ uri: "features/checkout/pay.feature", name: "Pay twice", line: 30, rule: "Cards" }),
  scenario({ uri: "features/checkout/pay.feature", name: "Pay twice", line: 36, rule: "Vouchers" }),
];

const stateOf = (entries: Record<string, unknown>[], scenarios = SCENARIOS, today = TODAY) =>
  matchQuarantine(asEntries(entries), scenarios, { today }).entries.map(({ state, matches }) => ({ state, matches }));

const base = { reason: "r", owner: "o", since: "2026-12-01" };

describe("matchQuarantine", () => {
  it("matches an entry by feature path and name, and never by line", () => {
    expect(stateOf([{ ...base, feature: "features/checkout/refunds.feature", scenario: "Refund a split payment" }])).toEqual([
      { state: "active", matches: [{ uri: "features/checkout/refunds.feature", line: 4 }] },
    ]);
    // The same scenario, moved down the file, is still found.
    const moved = SCENARIOS.map((entry) => (entry.line === 4 ? { ...entry, line: 40 } : entry));
    expect(stateOf([{ ...base, feature: "features/checkout/refunds.feature", scenario: "Refund a split payment" }], moved)[0]?.matches).toEqual([
      { uri: "features/checkout/refunds.feature", line: 40 },
    ]);
  });

  it("matches an outline by its name as written, with the placeholders", () => {
    expect(stateOf([{ ...base, feature: "features/checkout/pay.feature", rule: "Vouchers", scenario: "Pay with <method>" }])).toEqual([
      { state: "active", matches: [{ uri: "features/checkout/pay.feature", line: 8 }] },
    ]);
    expect(stateOf([{ ...base, feature: "features/checkout/pay.feature", rule: "Vouchers", scenario: "Pay with voucher" }])[0]?.state).toBe("unmatched");
  });

  it("uses rule to tell apart two scenarios of a feature that share a name, and without it they are ambiguous", () => {
    expect(stateOf([{ ...base, feature: "features/checkout/pay.feature", rule: "Cards", scenario: "Pay twice" }])).toEqual([
      { state: "active", matches: [{ uri: "features/checkout/pay.feature", line: 30 }] },
    ]);
    const bare = stateOf([{ ...base, feature: "features/checkout/pay.feature", scenario: "Pay twice" }]);
    expect(bare[0]?.state).toBe("ambiguous");
    expect(bare[0]?.matches).toHaveLength(2);
  });

  it("matches by @id: tag", () => {
    expect(stateOf([{ ...base, id: "checkout-17" }])).toEqual([
      { state: "active", matches: [{ uri: "features/checkout/refunds.feature", line: 9 }] },
    ]);
    expect(stateOf([{ ...base, id: "checkout-99" }])[0]?.state).toBe("unmatched");
  });

  it("narrows an outline to the rows whose named cells equal the given strings, by position", () => {
    expect(
      stateOf([{ ...base, feature: "features/checkout/pay.feature", rule: "Vouchers", scenario: "Pay with <method>", example: { method: "voucher" } }])
    ).toEqual([{ state: "active", matches: [{ uri: "features/checkout/pay.feature", line: 8, rows: [0, 2] }] }]);
  });

  it("is unmatched when no row has the cells, the column does not exist, or the scenario is not an outline", () => {
    const outline = { ...base, feature: "features/checkout/pay.feature", rule: "Vouchers", scenario: "Pay with <method>" };
    expect(stateOf([{ ...outline, example: { method: "cash" } }])[0]?.state).toBe("unmatched");
    expect(stateOf([{ ...outline, example: { colour: "red" } }])[0]?.state).toBe("unmatched");
    expect(stateOf([{ ...base, feature: "features/checkout/refunds.feature", scenario: "Refund in full", example: { a: "b" } }])[0]?.state).toBe("unmatched");
  });

  it("lets two entries hold two different rows of one outline", () => {
    const outline = { ...base, feature: "features/checkout/pay.feature", rule: "Vouchers", scenario: "Pay with <method>" };
    expect(stateOf([{ ...outline, example: { method: "voucher" } }, { ...outline, example: { method: "card" } }]).map((entry) => entry.state)).toEqual([
      "active",
      "active",
    ]);
  });

  it("is ambiguous, for both entries, when two entries name one scenario, or one scenario's rows, or a row and the whole outline", () => {
    const refund = { ...base, feature: "features/checkout/refunds.feature", scenario: "Refund in full" };
    expect(stateOf([refund, { ...base, id: "checkout-17" }]).map((entry) => entry.state)).toEqual(["ambiguous", "ambiguous"]);

    const outline = { ...base, feature: "features/checkout/pay.feature", rule: "Vouchers", scenario: "Pay with <method>" };
    expect(stateOf([{ ...outline, example: { method: "voucher" } }, { ...outline, example: { method: "voucher" } }]).map((entry) => entry.state)).toEqual([
      "ambiguous",
      "ambiguous",
    ]);
    expect(stateOf([outline, { ...outline, example: { method: "card" } }]).map((entry) => entry.state)).toEqual(["ambiguous", "ambiguous"]);
  });

  it("holds an entry through its expires day and expires it the day after, by the clock it is given", () => {
    const refund = { ...base, feature: "features/checkout/refunds.feature", scenario: "Refund in full", expires: "2026-12-13" };
    expect(stateOf([refund], SCENARIOS, "2026-12-13")[0]?.state).toBe("active");
    const after = stateOf([refund], SCENARIOS, "2026-12-14");
    expect(after).toEqual([{ state: "expired", matches: [] }]);
  });

  it("does not count an expired entry against another that names the same scenario", () => {
    const refund = { ...base, feature: "features/checkout/refunds.feature", scenario: "Refund in full" };
    expect(stateOf([{ ...refund, expires: "2026-12-01" }, refund]).map((entry) => entry.state)).toEqual(["expired", "active"]);
  });

  it("reads the ids of @id: tags", () => {
    expect(idsOf(["@smoke", "@id:checkout-17", "@id:", "@identity"])).toEqual(["checkout-17"]);
  });
});

describe("quarantineFindings", () => {
  const findings = (entries: Record<string, unknown>[], today = TODAY) => quarantineFindings(matchQuarantine(asEntries(entries), SCENARIOS, { today }));

  it("gives AM7002 (an error) for an expired entry, with the entry's index and the file", () => {
    const [found] = findings([{ ...base, feature: "features/checkout/refunds.feature", scenario: "Refund in full", expires: "2026-12-01", issue: "PAY-1" }]);
    expect(found).toMatchObject({ code: "AM7002", severity: "error", file: QUARANTINE_FILE, entry: 0 });
    expect(found?.message).toContain("entries[0]");
    expect(found?.message).toContain("expired on 2026-12-01");
    expect(found?.message).toContain("Owner: o");
  });

  it("gives AM7003 (a warning) for an entry that matches nothing", () => {
    const [found] = findings([{ ...base, feature: "features/gone.feature", scenario: "Gone" }]);
    expect(found).toMatchObject({ code: "AM7003", severity: "warning", file: QUARANTINE_FILE, entry: 0 });
    expect(found?.message).toContain("matches no scenario");
  });

  it("gives AM7004 (an error) to each entry of a clash, and names the scenarios of one that matches several", () => {
    const [first, second] = findings([
      { ...base, feature: "features/checkout/refunds.feature", scenario: "Refund in full" },
      { ...base, id: "checkout-17" },
    ]);
    expect([first?.code, second?.code]).toEqual(["AM7004", "AM7004"]);
    expect([first?.entry, second?.entry]).toEqual([0, 1]);
    expect(first?.message).toContain("entries[1]");

    const [many] = findings([{ ...base, feature: "features/checkout/pay.feature", scenario: "Pay twice" }]);
    expect(many?.message).toContain("matches 2 scenarios (features/checkout/pay.feature:30, features/checkout/pay.feature:36)");
  });

  it("gives nothing for an entry that holds", () => {
    expect(findings([{ ...base, id: "checkout-17" }])).toEqual([]);
  });
});

/** A model input with real feature text, as the loader builds it. */
const inputFor = (features: Record<string, string>, quarantine?: ProjectInput["quarantine"]): ProjectInput => ({
  root: "/work/project",
  config: { roots: { features: ["features"] } },
  features: Object.entries(features).map(([uri, text]) => featureInputFor(uri, parseGherkin(text), undefined, { steps: true })),
  steps: [],
  ...(quarantine ? { quarantine } : {}),
});

const PAY = `Feature: Pay

  @id:pay-1
  Scenario: Pay by card
    Given a card

  Rule: Vouchers
    Scenario Outline: Pay with <method>
      Given a <method>

      Examples:
        | method  | note |
        | voucher | a    |
        | card    | b    |

      Examples:
        | method  | note |
        | voucher | c    |
`;

describe("resolveProject with a quarantine file", () => {
  const quarantine = (entries: Record<string, unknown>[], today = TODAY) => ({ entries: asEntries(entries), today });

  it("matches the file to the whole project's scenarios, with outline rows from the feature text", () => {
    const model = resolveProject(
      inputFor(
        { "features/pay.feature": PAY },
        quarantine([
          { ...base, id: "pay-1" },
          { ...base, feature: "features/pay.feature", rule: "Vouchers", scenario: "Pay with <method>", example: { method: "voucher" } },
          { ...base, feature: "features/pay.feature", rule: "Vouchers", scenario: "Pay with <method>", example: { method: "card", note: "b" } },
        ])
      )
    );
    expect(model.quarantine?.file).toBe(QUARANTINE_FILE);
    expect(model.quarantine?.entries.map((entry) => [entry.state, entry.matches])).toEqual([
      ["active", [{ uri: "features/pay.feature", line: 4 }]],
      ["active", [{ uri: "features/pay.feature", line: 8, rows: [0, 2] }]],
      ["active", [{ uri: "features/pay.feature", line: 8, rows: [1] }]],
    ]);
    expect(model.diagnostics).toEqual([]);
  });

  it("leaves a project without the file with no quarantine and the revision it had", () => {
    const features = { "features/pay.feature": PAY };
    const without = resolveProject(inputFor(features));
    const empty = resolveProject(inputFor(features, quarantine([])));
    const full = resolveProject(inputFor(features, quarantine([{ ...base, id: "pay-1" }])));
    expect(without.quarantine).toBeUndefined();
    expect(empty.quarantine).toEqual({ file: QUARANTINE_FILE, entries: [] });
    expect(new Set([without.rev, full.rev]).size).toBe(2);
    // The model is JSON, so a manifest carries it.
    expect(JSON.parse(JSON.stringify(full)).quarantine).toEqual(full.quarantine);
  });

  it("reports the findings in the plan, for the whole project whatever the selection", () => {
    const input = inputFor(
      { "features/pay.feature": PAY, "features/other.feature": "Feature: Other\n\n  Scenario: Elsewhere\n    Given a thing\n" },
      quarantine([
        { ...base, id: "pay-1", expires: "2026-12-12" },
        { ...base, feature: "features/gone.feature", scenario: "Gone" },
        { ...base, feature: "features/other.feature", scenario: "Elsewhere" },
        { ...base, id: "no-such-id" },
      ])
    );
    const plan = planProject(resolveProject(input, { paths: ["features/other.feature"] }));
    expect(plan.diagnostics.filter((entry) => entry.code.startsWith("AM7")).map((entry) => [entry.code, entry.entry])).toEqual([
      ["AM7002", 0],
      ["AM7003", 1],
      ["AM7003", 3],
    ]);
    // No selection gives the same findings.
    expect(planProject(resolveProject(input)).diagnostics.filter((entry) => entry.code.startsWith("AM7")).map((entry) => entry.code)).toEqual([
      "AM7002",
      "AM7003",
      "AM7003",
    ]);
  });
});

describe("AM2402: a tag that does nothing since 1.0", () => {
  const TAGGED = `@failing
Feature: Tagged

  @Fails
  Scenario: Declined card
    Given a card

  Rule: Refunds
    @fails
    Scenario: Refund twice
      Given a refund

    Scenario Outline: Refund <kind>
      Given a <kind>

      @fails
      Examples:
        | kind |
        | part |

  Scenario: Fine
    Given a thing
`;

  it("warns for each feature, rule, scenario or Examples block that carries the tag, once where it is written", () => {
    const plan = planProject(resolveProject(inputFor({ "features/tagged.feature": TAGGED })));
    const found = plan.diagnostics.filter((entry) => entry.code === "AM2402");
    expect(found.map((entry) => [entry.line, entry.severity, entry.uri])).toEqual([
      [2, "warning", "features/tagged.feature"],
      [5, "warning", "features/tagged.feature"],
      [10, "warning", "features/tagged.feature"],
      [17, "warning", "features/tagged.feature"],
    ]);
    // The feature's tag is not repeated on its scenarios, which inherit it; the same tag written again is not reported twice.
    expect(found[0]?.message).toContain('The @failing tag on Feature "Tagged" does nothing since 1.0');
    expect(found[1]?.message).toContain('The @Fails tag on Scenario "Declined card"');
    expect(found[2]?.message).toContain('Scenario "Refund twice"');
    expect(found[3]?.message).toContain("an Examples block");
  });

  it("says the tag does nothing since 1.0, and names the quarantine file", () => {
    const plan = planProject(resolveProject(inputFor({ "features/tagged.feature": TAGGED })));
    const scenarioFinding = plan.diagnostics.find((entry) => entry.code === "AM2402" && entry.line === 5);
    expect(scenarioFinding?.message).toContain("does nothing since 1.0");
    expect(scenarioFinding?.message).toContain("The scenario runs and reports what it does");
    expect(scenarioFinding?.message).toContain(QUARANTINE_FILE);
    expect(scenarioFinding?.message).not.toContain("inverts the result");
    expect(scenarioFinding?.message).not.toContain("removed in 1.0");
    const featureFinding = plan.diagnostics.find((entry) => entry.code === "AM2402" && entry.line === 2);
    expect(featureFinding?.message).toContain("Its scenarios run and report what they do");
  });

  it("shows the quarantine entry to write, for the scenario", () => {
    const plan = planProject(resolveProject(inputFor({ "features/tagged.feature": TAGGED })));
    const scenarioFinding = plan.diagnostics.find((entry) => entry.code === "AM2402" && entry.line === 5);
    expect(scenarioFinding?.message).toContain(QUARANTINE_FILE);
    expect(scenarioFinding?.message).toContain(
      '{"feature":"features/tagged.feature","scenario":"Declined card","reason":"why it fails","owner":"who fixes it","since":"YYYY-MM-DD"}'
    );
    const ruled = plan.diagnostics.find((entry) => entry.code === "AM2402" && entry.line === 10);
    expect(ruled?.message).toContain('"rule":"Refunds"');
  });

  it("does not warn for a feature the selection leaves out, or for other tags", () => {
    const input = inputFor({ "features/tagged.feature": TAGGED, "features/clean.feature": "@slow @concurrent\nFeature: Clean\n\n  Scenario: Fine\n    Given a thing\n" });
    expect(planProject(resolveProject(input, { paths: ["features/clean.feature"] })).diagnostics.filter((entry) => entry.code === "AM2402")).toEqual([]);
  });
});

describe("loading the quarantine file", () => {
  let root: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "autometa-quarantine-"));
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const CONFIG = `import { defineConfig } from "@autometa/config";
export default defineConfig({ default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } } });
`;

  const project = (name: string, quarantine?: string): string => {
    const folder = join(root, name);
    const files: Record<string, string> = {
      "autometa.config.ts": CONFIG,
      "features/pay.feature": PAY,
      "steps/a.steps.ts": "export {};\n",
      ...(quarantine !== undefined ? { [QUARANTINE_FILE]: quarantine } : {}),
    };
    for (const [path, content] of Object.entries(files)) {
      const target = join(folder, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    return folder;
  };

  it("has no entries when the file is absent", async () => {
    const cwd = project("absent");
    const loaded = await loadProject({ cwd, env: {} });
    expect(loaded.input.quarantine).toBeUndefined();
    expect(resolveLoadedProject(loaded).quarantine).toBeUndefined();
  });

  it("reads the file from the project root, with the day from the clock it is given", async () => {
    const cwd = project("present", JSON.stringify(file({ ...base, id: "pay-1", expires: "2026-12-13" })));
    const held = await loadProject({ cwd, env: {}, now: () => new Date("2026-12-13T23:59:59Z") });
    expect(resolveLoadedProject(held).quarantine?.entries.map((found) => found.state)).toEqual(["active"]);
    const late = loadProjectSync({ cwd, env: {}, now: () => new Date("2026-12-14T00:00:00Z") });
    expect(resolveLoadedProject(late).quarantine?.entries.map((found) => found.state)).toEqual(["expired"]);
  });

  it("throws every AM7001 finding as a ProjectError with exit code 2, from the async and the sync load", async () => {
    const cwd = project("invalid", JSON.stringify(file(entry({ since: "soon" }), entry({ owner: undefined }))));
    const failure = await loadProject({ cwd, env: {} }).then(
      () => undefined,
      (error: unknown) => error
    );
    expect(failure).toBeInstanceOf(ProjectError);
    const error = failure as ProjectError;
    expect(error.exitCode).toBe(2);
    expect(error.diagnostics.map((found) => [found.code, found.entry])).toEqual([
      ["AM7001", 0],
      ["AM7001", 1],
    ]);
    expect(() => loadProjectSync({ cwd, env: {} })).toThrowError(expect.objectContaining({ code: "AM7001", exitCode: 2 }));
  });

  describe("with modules.relativeRoots, a module filter does not narrow what the file is checked against (D-128)", () => {
    const MODULES_CONFIG = `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    modules: {
      relativeRoots: { features: ["features"] },
      groups: { shop: { root: "modules", modules: ["a", "b"] } },
    },
  },
});
`;
    const modules = (name: string, quarantine: unknown): string => {
      const folder = join(root, name);
      const files: Record<string, string> = {
        "autometa.config.ts": MODULES_CONFIG,
        "modules/a/features/a.feature": "Feature: A\n\n  @id:shared\n  Scenario: In module A\n    Given a\n",
        "modules/b/features/b.feature": "Feature: B\n\n  @id:shared\n  Scenario: In module B\n    Given b\n\n  Scenario: Only in B\n    Given b\n",
        [QUARANTINE_FILE]: JSON.stringify(quarantine),
      };
      for (const [path, content] of Object.entries(files)) {
        const target = join(folder, ...path.split("/"));
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content, "utf8");
      }
      return folder;
    };
    const diagnosticsOf = (loaded: Awaited<ReturnType<typeof loadProject>>): string[] =>
      planProject(resolveLoadedProject(loaded)).diagnostics.map((found) => `${found.code}:${found.entry}`);

    it("matches an entry for a scenario of module B while only module A is selected, and keeps the selected roots", async () => {
      const cwd = modules("module-b-entry", file(entry({ feature: "modules/b/features/b.feature", scenario: "Only in B" })));
      const loaded = await loadProject({ cwd, env: {}, modules: ["a"] });
      // The fixture's two modules share an @id:, which is AM2115 whatever the file says.
      expect(diagnosticsOf(loaded)).toEqual(["AM2115:undefined"]);
      expect(loaded.input.features.map((feature) => feature.uri)).toEqual(["modules/a/features/a.feature"]);
      expect(resolveLoadedProject(loaded).quarantine?.entries.map((found) => found.state)).toEqual(["active"]);
      const sync = loadProjectSync({ cwd, env: {}, modules: ["a"] });
      expect(diagnosticsOf(sync as never)).toEqual(["AM2115:undefined"]);
    });

    it("finds an @id used in two modules ambiguous with one module selected", async () => {
      const cwd = modules("shared-id", file({ ...base, id: "shared" }));
      const loaded = await loadProject({ cwd, env: {}, modules: ["a"] });
      expect(diagnosticsOf(loaded)).toEqual(["AM2115:undefined", "AM7004:0"]);
      expect(diagnosticsOf(await loadProject({ cwd, env: {} }))).toEqual(["AM2115:undefined", "AM7004:0"]);
    });

    it("finds a duplicate @id across modules with one module selected and no quarantine file (AM2115)", async () => {
      const cwd = modules("shared-id-no-file", file());
      rmSync(join(cwd, QUARANTINE_FILE));
      for (const loaded of [await loadProject({ cwd, env: {}, modules: ["a"] }), loadProjectSync({ cwd, env: {}, modules: ["a"] })]) {
        expect(loaded.input.features.map((feature) => feature.uri)).toEqual(["modules/a/features/a.feature"]);
        expect(diagnosticsOf(loaded as never)).toEqual(["AM2115:undefined"]);
      }
    });
  });

  it("collects the example rows and the mode tags of the feature text", async () => {
    const cwd = project("cells", JSON.stringify(file({ ...base, feature: "features/pay.feature", rule: "Vouchers", scenario: "Pay with <method>", example: { note: "c" } })));
    const loaded = await loadProject({ cwd, env: {} });
    const model = resolveLoadedProject(loaded);
    expect(model.quarantine?.entries[0]?.matches).toEqual([{ uri: "features/pay.feature", line: 8, rows: [2] }]);
  });
});
