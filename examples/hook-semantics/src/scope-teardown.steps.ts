import { record, targetOf } from "./journal";
import { AfterFeature, AfterRule } from "./runner";

// Feature and rule teardown (features/scope-teardown.feature). The failing hook
// has the higher order, so it runs first; the hook after it must still run.

AfterRule("rule: flaky teardown", (context) => {
  record(targetOf(context), "rule: flaky teardown", "threw");
  throw new Error(`rule teardown failed for "${targetOf(context)}"`);
})
  .tags("@scope-teardown")
  .order(2);

AfterRule("rule: close connection", (context) => {
  record(targetOf(context), "rule: close connection");
})
  .tags("@scope-teardown")
  .order(1);

AfterFeature("feature: flaky teardown", (context) => {
  record(targetOf(context), "feature: flaky teardown", "threw");
  throw new Error(`feature teardown failed for "${targetOf(context)}"`);
})
  .tags("@scope-teardown")
  .order(2);

AfterFeature("feature: close connection", (context) => {
  record(targetOf(context), "feature: close connection");
})
  .tags("@scope-teardown")
  .order(1);
