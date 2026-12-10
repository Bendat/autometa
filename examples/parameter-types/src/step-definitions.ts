// Entry point referenced by autometa.config.ts. The Vitest plugin and the Jest
// transformer both load this file and pick up the exported steps environment.
export { stepsEnvironment } from "./runner";

import "./steps/booleans.steps";
import "./steps/dates.steps";
import "./steps/ordinals.steps";
import "./steps/text.steps";
import "./steps/migration.steps";
import "./steps/matching.steps";
import "./steps/isolated-runner.steps";
