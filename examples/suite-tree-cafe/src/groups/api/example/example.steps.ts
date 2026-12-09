import { journal, ruleJournal } from "../../../journal";
import { AfterFeature, AfterRule, BeforeFeature, BeforeRule, Given, Then } from "#groups/api/example";

// The api/other module has a step with this very text. Each module sees only its own, so a feature in this module
// never reaches the other one.
Given("the api module step is visible", () => {
  journal.record("api:example:seen");
});

Then("only the example module's step ran", ({ ensure }) => {
  ensure(journal.entries().filter((entry) => entry.endsWith(":seen") && entry.startsWith("api:"))).toEqual([
    "api:seen",
    "api:example:seen",
  ]);
});

// ---- rule hooks (rules.feature). A rule hook runs once for each `Rule:`, never for a scenario outside one.
BeforeFeature(() => {
  ruleJournal.clear();
});

BeforeRule(({ rule }) => {
  ruleJournal.record(`example before ${rule.name}`);
});

// `tags` is matched against the rule's tags and its feature's: only the rule tagged @late.
BeforeRule({ name: "note the late rule", tags: "@late" }, ({ rule }) => {
  ruleJournal.record(`example late ${rule.name} (${rule.tags.join(" ")})`);
});

AfterRule(({ rule }) => {
  ruleJournal.record(`example after ${rule.name}`);
});

// After the feature's last rule: every hook ran for each rule, and the module's AfterRule ran before the group's.
AfterFeature(({ feature, ensure }) => {
  if (!feature.uri.endsWith("rules.feature")) {
    return;
  }
  ensure(ruleJournal.entries()).toEqual([
    "api before Mornings",
    "example before Mornings",
    "example after Mornings",
    "api after Mornings",
    "api before Evenings",
    "example before Evenings",
    "example late Evenings (@late)",
    "example after Evenings",
    "api after Evenings",
  ]);
});

Then("no rule hook has run", ({ ensure }) => {
  ensure(ruleJournal.entries()).toEqual([]);
});

Then("the rule hooks ran: {string}", (expected: string, { ensure }) => {
  ensure(ruleJournal.entries().join(", ")).toBe(expected);
});
