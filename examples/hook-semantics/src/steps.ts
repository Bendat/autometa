// Entry point listed in autometa.config.ts (roots.steps). Importing a module
// registers its hooks and steps; exporting the steps environment lets the
// Vitest plugin and the Jest transformer find it.
import "./hook-tags.steps";
import "./after-hooks.steps";
import "./scope-teardown.steps";
import "./timeouts.steps";
import "./soft-assertions.steps";
import "./async-assertions.steps";

export { stepsEnvironment } from "./runner";
