import { FEATURE_SCOPE, record } from "./journal";
import { AfterFeature } from "./suite";

// Feature teardown (features/scope-teardown.feature). The failing hook has the higher order, so it runs first; the hook
// after it must still run.

// TODO(D-67): the feature's name is not given to a feature hook, so the message cannot name the feature the way the
// builder's message did. The journal's scope is FEATURE_SCOPE for the same reason (see journal.ts).
AfterFeature({ tags: "@scope-teardown", order: 2 }, () => {
  record(FEATURE_SCOPE, "feature: flaky teardown", "threw");
  throw new Error("feature teardown failed");
});

AfterFeature({ tags: "@scope-teardown", order: 1 }, () => {
  record(FEATURE_SCOPE, "feature: close connection");
});

// TODO(D-67): features/scope-teardown.feature also has "rule: flaky teardown" and "rule: close connection" (AfterRule
// hooks). The suite tree has no Rule node, so they are not registered.
