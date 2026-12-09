import { FEATURE_SCOPE, record } from "./journal";
import { Before, BeforeFeature, BeforeStep, Given, Then } from "./suite";

// ---------------------------------------------------------------------------
// Scenario hooks filtered by tags (features/hook-tags.feature)
// ---------------------------------------------------------------------------

// A tag expression: the scenario must carry the tag. Tags are inherited from a Rule and from an Examples row, so
// these hooks match the scenarios of a tagged rule or of an example row that carries the tag.
Before({ tags: "@seed" }, ({ state, scenario }) => {
  state.setupHooks = [...state.setupHooks, "seed"];
  record(scenario.name, "seed");
});

// A tag expression that combines two tags.
Before({ tags: "@seed and not @readonly" }, ({ state, scenario }) => {
  state.setupHooks = [...state.setupHooks, "seed-writable"];
  record(scenario.name, "seed-writable");
});

// Several alternatives are OR-ed: this runs for @admin or @support scenarios.
Before({ tags: "@admin or @support" }, ({ state, scenario }) => {
  state.setupHooks = [...state.setupHooks, "staff"];
  record(scenario.name, "staff");
});

// Matches a tag that only one Examples block carries.
Before({ tags: "@eu" }, ({ state, scenario }) => {
  state.setupHooks = [...state.setupHooks, "eu-only"];
  record(scenario.name, "eu-only");
});

// Matches a tag declared on a Rule; scenarios inside the rule inherit it.
Before({ tags: "@billing" }, ({ state, scenario }) => {
  state.setupHooks = [...state.setupHooks, "billing"];
  record(scenario.name, "billing");
});

// Step hooks use the scenario's effective tags too.
BeforeStep({ tags: "@trace" }, ({ state }) => {
  state.traceCount += 1;
});

// ---------------------------------------------------------------------------
// Feature hooks filtered by tags (features/hook-tags.feature). They run once per feature file, before any scenario
// exists, so the integration test checks them through the journal. The journal's scope is FEATURE_SCOPE for now: see
// journal.ts.
// ---------------------------------------------------------------------------

BeforeFeature(() => {
  record(FEATURE_SCOPE, "feature: always");
});

BeforeFeature({ tags: "@hook-tags" }, () => {
  record(FEATURE_SCOPE, "feature: hook-tags");
});

BeforeFeature({ tags: "@no-feature-has-this-tag" }, () => {
  record(FEATURE_SCOPE, "feature: never");
});

// TODO(D-67): the rule hooks of features/hook-tags.feature are not built. The suite tree has no Rule node, so there is
// no BeforeRule to register "rule: billing" (tags @billing) or "rule: never" (tags @billing and @no-rule-has-this-tag) on.
// Scenarios inside a tagged rule still get the scenario hooks above, because their tags are inherited.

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
