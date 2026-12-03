import { describeHookSemantics } from "./hook-semantics.suite";

// Runs features/*.feature through Vitest with the Autometa plugin
// (vitest.config.ts) and asserts the outcome.
describeHookSemantics("vitest");
