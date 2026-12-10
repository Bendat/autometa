import { record } from "./journal";
import { Before, BeforeFeature, BeforeRule, BeforeStep, Given, Then } from "./suite";

// ---------------------------------------------------------------------------
// Scenario hooks filtered by tags (features/hook-tags.feature)
// ---------------------------------------------------------------------------

// A tag expression: the scenario must carry the tag. Tags are inherited from a Rule and from an Examples row, so
// these hooks match the scenarios of a tagged rule or of an example row that carries the tag.
Before({ name: "seed", tags: "@seed" }, ({ state, scenario }) => {
  state.setupHooks = [...state.setupHooks, "seed"];
  record(scenario.name, "seed");
});

// A tag expression that combines two tags.
Before({ name: "seed-writable", tags: "@seed and not @readonly" }, ({ state, scenario }) => {
  state.setupHooks = [...state.setupHooks, "seed-writable"];
  record(scenario.name, "seed-writable");
});

// Several alternatives are OR-ed: this runs for @admin or @support scenarios.
Before({ name: "staff", tags: "@admin or @support" }, ({ state, scenario }) => {
  state.setupHooks = [...state.setupHooks, "staff"];
  record(scenario.name, "staff");
});

// Matches a tag that only one Examples block carries.
Before({ name: "eu-only", tags: "@eu" }, ({ state, scenario }) => {
  state.setupHooks = [...state.setupHooks, "eu-only"];
  record(scenario.name, "eu-only");
});

// Matches a tag declared on a Rule; scenarios inside the rule inherit it.
Before({ name: "billing", tags: "@billing" }, ({ state, scenario }) => {
  state.setupHooks = [...state.setupHooks, "billing"];
  record(scenario.name, "billing");
});

// Step hooks use the scenario's effective tags too. The step the hook runs for is on the world: its keyword as written in
// the feature file, its text and its line.
BeforeStep({ name: "trace", tags: "@trace" }, ({ state, scenario, step }) => {
  state.traceCount += 1;
  record(scenario.name, `trace: ${step.keyword} ${step.text} (line ${step.line})`);
});

// A row of a scenario outline has `scenario.example`: its index in its own Examples table, and its cells by header. A
// scenario that is not a row has no `example`, so this untagged hook records nothing for it.
Before({ name: "example row" }, ({ scenario }) => {
  if (scenario.example) {
    record(scenario.name, `example row ${scenario.example.index}: ${JSON.stringify(scenario.example.values)}`);
  }
});

// ---------------------------------------------------------------------------
// Feature and rule hooks filtered by tags (features/hook-tags.feature). A feature hook runs once per feature file and a
// rule hook once per Rule, both before any of their scenarios, so the integration test checks them through the journal.
// The journal's scope is the feature's name (`feature.name`) or the rule's (`rule.name`).
// ---------------------------------------------------------------------------

BeforeFeature({ name: "feature: always" }, ({ feature }) => {
  record(feature.name, "feature: always");
});

BeforeFeature({ name: "feature: hook-tags", tags: "@hook-tags" }, ({ feature }) => {
  record(feature.name, "feature: hook-tags");
});

BeforeFeature({ name: "feature: never", tags: "@no-feature-has-this-tag" }, ({ feature }) => {
  record(feature.name, "feature: never");
});

// A rule hook without tags runs once for each Rule of every feature, and never for a scenario outside a rule.
BeforeRule({ name: "rule: always" }, ({ rule }) => {
  record(rule.name, "rule: always");
});

// The tags of a rule hook are matched against the rule's tags and its feature's: "@billing" is declared on the Rule.
BeforeRule({ name: "rule: billing", tags: "@billing" }, ({ rule }) => {
  record(rule.name, "rule: billing");
});

BeforeRule({ name: "rule: never", tags: "@billing and @no-rule-has-this-tag" }, ({ rule }) => {
  record(rule.name, "rule: never");
});

// A rule's tags are its own and its feature's, so a hook can read what it was matched against. They are sorted here: which
// of the two groups comes first is the tree's to choose.
BeforeRule({ name: "rule: tags", tags: "@hook-tags" }, ({ rule }) => {
  record(rule.name, `rule tags: ${[...rule.tags].sort().join(" ")}`);
});

const parseList = (value: string): string[] =>
  value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .sort();

Then("the setup hooks that ran were {string}", (expected: string, { state }) => {
  const actual = [...state.setupHooks].sort();
  const wanted = parseList(expected);
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
    throw new Error(
      `Expected setup hooks [${wanted.join(", ")}] but these ran: [${actual.join(", ")}]`
    );
  }
});

Given("a first step", () => undefined);
Given("a second step", () => undefined);

Then("the trace hook ran before each of the {int} steps", (expected: number, { state }) => {
  if (state.traceCount !== expected) {
    throw new Error(`Expected the trace hook to run ${expected} times but it ran ${state.traceCount} times`);
  }
});

Then("the trace hook did not run", ({ state }) => {
  if (state.traceCount !== 0) {
    throw new Error(`Expected the trace hook not to run but it ran ${state.traceCount} times`);
  }
});
