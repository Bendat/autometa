/**
 * The root of the hook-semantics suite tree. Every feature in `features/` runs on it (a feature outside a group's folder
 * is on the root), and the step files import `Given`, `When`, `Then` and the hooks from here.
 *
 * Where the builder version had `CucumberRunner.builder().withWorld(...)` and a `steps()` environment, the tree has:
 *
 * | Builder                            | Suite tree                                                     |
 * | ---------------------------------- | -------------------------------------------------------------- |
 * | `world.scenario`                   | `scenario.name`, on the scenario's hooks and steps             |
 * | `world.setupHooks`, `traceCount`   | `state` slots, set by the first `Before` hook                  |
 * | `.order(n)` / `.tags(...)`         | `{ order, tags }` as the first argument of the hook            |
 * | `BeforeScenario` / `AfterScenario` | `Before` / `After`                                             |
 * | `BeforeRule` / `AfterRule`         | the same names, with `rule.name` and `rule.tags` on the world  |
 * | a hook's `timeout`                 | `{ timeout: "100ms" }` (milliseconds or a duration string)     |
 * | a hook's description               | `{ name: "warm cache" }`, named in the failure of a hook       |
 * | the feature, the outline row       | `feature.name`, `scenario.example`, `step.keyword` and `line`  |
 * | the outcome of a scenario or step  | `scenario.status` and `step.status` with `error`               |
 */
import { defineSuite, slot } from "@autometa/autometa";

import { record } from "./journal";

export const root = defineSuite({
  // What a scenario remembers between its hooks and steps. Every scenario starts with these empty.
  state: {
    setupHooks: slot<string[]>(),
    traceCount: slot<number>(),
  },
});

export const {
  Given,
  When,
  Then,
  Before,
  After,
  BeforeStep,
  AfterStep,
  BeforeFeature,
  AfterFeature,
  BeforeRule,
  AfterRule,
} = root;

// An untagged hook runs for every scenario in every feature. `order: 1` makes it the first Before hook, so every later
// hook and step can read `state` (the slots start empty, and this hook fills them in).
Before({ name: "always", order: 1 }, ({ state, scenario }) => {
  state.setupHooks = ["always"];
  state.traceCount = 0;
  record(scenario.name, "always");
});
