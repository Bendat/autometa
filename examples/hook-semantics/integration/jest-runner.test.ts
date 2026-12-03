import { describeHookSemantics } from "./hook-semantics.suite";

// Runs the same features through Jest with the Autometa transformer
// (jest.config.cjs) and asserts the same outcome.
describeHookSemantics("jest");
