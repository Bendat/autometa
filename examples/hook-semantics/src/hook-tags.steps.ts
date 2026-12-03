import { record, targetOf } from "./journal";
import {
  BeforeFeature,
  BeforeRule,
  BeforeScenario,
  BeforeStep,
  Given,
  Then,
} from "./runner";

// ---------------------------------------------------------------------------
// Scenario hooks filtered by tags (features/hook-tags.feature)
// ---------------------------------------------------------------------------

// A single tag, added with the fluent `.tags(...)` modifier.
BeforeScenario("seed", (context) => {
  context.world.setupHooks.push("seed");
  record(targetOf(context), "seed");
}).tags("@seed");

// A tag expression, passed through the `tags` option.
BeforeScenario(
  "seed-writable",
  (context) => {
    context.world.setupHooks.push("seed-writable");
    record(targetOf(context), "seed-writable");
  },
  { tags: ["@seed and not @readonly"] }
);

// Several entries are OR-ed: this runs for @admin or @support scenarios.
BeforeScenario("staff", (context) => {
  context.world.setupHooks.push("staff");
  record(targetOf(context), "staff");
}).tags("@admin", "@support");

// Matches a tag that only one Examples block carries.
BeforeScenario("eu-only", (context) => {
  context.world.setupHooks.push("eu-only");
  record(targetOf(context), "eu-only");
}).tags("@eu");

// Matches a tag declared on a Rule; scenarios inside the rule inherit it.
BeforeScenario("billing", (context) => {
  context.world.setupHooks.push("billing");
  record(targetOf(context), "billing");
}).tags("@billing");

// Step hooks use the scenario's effective tags too.
BeforeStep("trace", ({ world }) => {
  world.traceCount += 1;
}).tags("@trace");

// ---------------------------------------------------------------------------
// Feature and rule hooks filtered by tags. They run once per feature or rule,
// before any scenario world exists, so the integration test checks them
// through the journal.
// ---------------------------------------------------------------------------

BeforeFeature("feature: always", (context) => {
  record(targetOf(context), "feature: always");
});

BeforeFeature("feature: hook-tags", (context) => {
  record(targetOf(context), "feature: hook-tags");
}).tags("@hook-tags");

BeforeFeature("feature: never", (context) => {
  record(targetOf(context), "feature: never");
}).tags("@no-feature-has-this-tag");

BeforeRule("rule: billing", (context) => {
  record(targetOf(context), "rule: billing");
}).tags("@billing");

BeforeRule("rule: never", (context) => {
  record(targetOf(context), "rule: never");
}).tags("@billing and @no-rule-has-this-tag");

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

const parseList = (value: string): string[] =>
  value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .sort();

Then("the setup hooks that ran were {string}", (expected: string, world) => {
  const actual = [...world.setupHooks].sort();
  const wanted = parseList(expected);
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
    throw new Error(
      `Expected setup hooks [${wanted.join(", ")}] but these ran: [${actual.join(", ")}]`
    );
  }
});

Given("a first step", () => undefined);
Given("a second step", () => undefined);

Then("the trace hook ran before each of the {int} steps", (expected: number, world) => {
  if (world.traceCount !== expected) {
    throw new Error(`Expected the trace hook to run ${expected} times but it ran ${world.traceCount} times`);
  }
});

Then("the trace hook did not run", (world) => {
  if (world.traceCount !== 0) {
    throw new Error(`Expected the trace hook not to run but it ran ${world.traceCount} times`);
  }
});
