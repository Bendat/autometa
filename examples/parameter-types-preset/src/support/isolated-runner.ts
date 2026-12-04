import { defineConfig } from "@autometa/core/config";
import { runScenarioExecution } from "@autometa/executor";
import { parseGherkin } from "@autometa/gherkin";
import type { RunnerStepsSurface } from "@autometa/runner";

import type { ProbeOutcome } from "../world";

/*
 * Runs a one-step Gherkin scenario through a separately built runner.
 *
 * Opt-in behaviour can only be shown with more than one runner: one without the
 * preset, one with it, one that cherry-picks, one that conflicts. Each probe uses
 * the same pipeline the Vitest plugin and the Jest transformer use:
 * `coordinateFeature` builds the test plan (pairing Gherkin steps with step
 * definitions through the runner's parameter registry) and `runScenarioExecution`
 * resolves the arguments and calls the handler.
 */

const PROBE_FEATURE = "Isolated probe";
const PROBE_SCENARIO = "Probe";

const probeConfig = defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features"],
      steps: ["src"],
    },
  },
}).current();

export async function runIsolatedStep(
  steps: RunnerStepsSurface<unknown>,
  expressions: readonly string[],
  stepText: string
): Promise<ProbeOutcome> {
  let received: unknown[] | undefined;

  steps.feature(PROBE_FEATURE, () => {
    steps.scenario(PROBE_SCENARIO, () => {
      for (const expression of expressions) {
        steps.given(expression, (...args: unknown[]) => {
          // The world is always the last handler argument.
          received = args.slice(0, -1);
        });
      }
    });
  });

  const feature = parseGherkin(
    [
      `Feature: ${PROBE_FEATURE}`,
      `  Scenario: ${PROBE_SCENARIO}`,
      `    Given ${stepText}`,
      "",
    ].join("\n")
  );

  const { plan, adapter } = steps.coordinateFeature({
    feature,
    config: probeConfig,
  });
  const [execution] = plan.listExecutables();
  if (!execution) {
    throw new Error(
      "The isolated probe did not produce an executable scenario"
    );
  }

  const world = await adapter.createWorld(execution.scope, undefined);
  try {
    await runScenarioExecution(execution, {
      world,
      parameterRegistry: adapter.getParameterRegistry(),
      beforeStepHooks: [],
      afterStepHooks: [],
      invokeHooks: async () => undefined,
    });
  } catch {
    // The failure is recorded on execution.result; assertions read it from there.
  }

  const { status, error } = execution.result;
  return {
    status,
    error:
      error instanceof Error
        ? error.message
        : error === undefined
        ? undefined
        : String(error),
    args: received,
  };
}
