import { record } from "./journal";
import { AfterFeature, AfterRule } from "./suite";

// Feature and rule teardown (features/scope-teardown.feature). In each pair the failing hook has the higher order, so it
// runs first; the hook after it must still run. An AfterFeature or AfterRule hook runs once its scenarios are done, so
// its failure belongs to no scenario: the runner reports it against the feature's suite. The journal's scope is the
// feature's name or the rule's, and the message names the one it failed for.

AfterRule({ name: "rule: flaky teardown", tags: "@scope-teardown", order: 2 }, ({ rule }) => {
  record(rule.name, "rule: flaky teardown", "threw");
  throw new Error(`rule teardown failed for "${rule.name}"`);
});

AfterRule({ name: "rule: close connection", tags: "@scope-teardown", order: 1 }, ({ rule }) => {
  record(rule.name, "rule: close connection");
});

AfterFeature({ name: "feature: flaky teardown", tags: "@scope-teardown", order: 2 }, ({ feature }) => {
  record(feature.name, "feature: flaky teardown", "threw");
  throw new Error(`feature teardown failed for "${feature.name}"`);
});

AfterFeature({ name: "feature: close connection", tags: "@scope-teardown", order: 1 }, ({ feature }) => {
  record(feature.name, "feature: close connection");
});
