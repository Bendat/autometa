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
 * | `BeforeRule` / `AfterRule`         | not built yet (see `TODO(D-67)` in `src/after-hooks.steps.ts`) |
 * | a hook's `timeout`                 | not built yet (see `TODO(D-67)` in `src/timeouts.steps.ts`)   |
 */
import { defineSuite, slot } from "@autometa/core";

import { record } from "./journal";

export const root = defineSuite({
  // What a scenario remembers between its hooks and steps. Every scenario starts with these empty.
  state: {
    setupHooks: slot<string[]>(),
    traceCount: slot<number>(),
  },
});

export const { Given, When, Then, Before, After, BeforeStep, AfterStep, BeforeFeature, AfterFeature } = root;

// An untagged hook runs for every scenario in every feature. `order: 1` makes it the first Before hook, so every later
// hook and step can read `state` (the slots start empty, and this hook fills them in).
Before({ order: 1 }, ({ state, scenario }) => {
  state.setupHooks = ["always"];
  state.traceCount = 0;
  record(scenario.name, "always");
});
