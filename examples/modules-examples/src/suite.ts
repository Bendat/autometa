/**
 * The root of the modules-examples suite tree. Every group and module below it sees these steps, hooks, parameter
 * types, facets, state and fixtures. Step files import `Given`, `When`, `Then` and the hooks from their node.
 *
 * Where the builder version had a base runner that every group derived from, the tree has:
 *
 * | Builder                                  | Suite tree                                             |
 * | ---------------------------------------- | ------------------------------------------------------ |
 * | `CucumberRunner.builder<BaseWorld>()`    | `defineSuite({ ... })`, exported as `root`             |
 * | `.withWorld(defaults)`, `world.state`    | `state: { name: slot<T>() }`, read as `state.name`     |
 * | `.app(platformCompositionRoot)`          | `fixtures()`, read as `app.audit`, built per scenario  |
 * | `.assertionPlugins({ lifecycle })`       | `assertions: { facets: { lifecycle } }`, `defineFacet` |
 * | `.parameterTypes([...])`                 | `parameterTypes: [defineParameterType(...)]`           |
 * | `common.steps.ts` on `baseRunner.steps()`| steps and hooks on this root, inherited by every node   |
 * | `baseRunner.group("x")`, `.extendWorld`  | `root.group("x", { state, fixtures })`                  |
 * | `BeforeScenario`, `AfterScenario`        | `Before`, `After`, with a name as an option            |
 * | `.derivable()`, `.steps()`               | not needed: a node inherits from its parent            |
 */
import {
  defineFacet,
  defineParameterType,
  defineSuite,
  slot,
  type FacetContext,
} from "@autometa/autometa";

import { AuditLog } from "./audit-log";
import { recordLifecycle } from "./lifecycle";

/**
 * `{trail}` in a step's text: "a > b > c" becomes `["a", "b", "c"]`. The transformer gets the matched text, as the
 * expression has no capture group.
 */
const trail = defineParameterType({
  name: "trail",
  regexp: /[\w:-]+(?: > [\w:-]+)*/,
  transformer: (text: string): string[] => text.split(" > "),
});

/**
 * `ensure.lifecycle.is(expected)`: the scenario's lifecycle so far is exactly `expected`, in order. The context needs
 * the `lifecycle` fixture, which the root declares below, and reads it from the world the step runs in.
 */
const lifecycle = defineFacet(
  ({ ensure, world }: FacetContext<{ app: { lifecycle: string[] } }>) => ({
    is(expected: readonly string[]) {
      ensure([...world.app.lifecycle], { label: "scenario lifecycle" }).toStrictEqual([...expected]);
    },
  })
);

export const root = defineSuite({
  parameterTypes: [trail],
  assertions: { facets: { lifecycle } },
  // What a scenario remembers. Every slot starts empty, so a step that reads one must set it first.
  state: {
    rootLoaded: slot<boolean>(),
    commonLoaded: slot<boolean>(),
  },
  fixtures() {
    return {
      // The ordered record of the hooks that ran in this scenario. Each scenario starts with an empty one.
      lifecycle: (): string[] => [],
      // The audit log of the base app. Each scenario gets its own, so a scenario sees only what it audited.
      audit: () => new AuditLog(),
    };
  },
});

export const { Given, When, Then, Before, After } = root;

// Runs once per scenario, in the root and in every group and module. With equal `order`, the root's runs first.
Before({ name: "record root setup" }, ({ app, scenario }) => {
  recordLifecycle(app.lifecycle, scenario.name, "root:before");
});

After({ name: "record root teardown" }, ({ app, scenario }) => {
  recordLifecycle(app.lifecycle, scenario.name, "root:after");
});

Given("the root steps are loaded", ({ state }) => {
  state.rootLoaded = true;
});

Given("the common steps are loaded", ({ state }) => {
  state.commonLoaded = true;
});

Then("the lifecycle so far is {trail}", (expected: string[], { ensure }) => {
  ensure.lifecycle.is(expected);
});
