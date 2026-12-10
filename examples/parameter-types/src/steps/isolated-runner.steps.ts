import { CucumberRunner } from "@autometa/core/runner";
import {
  autometaParameterTypes,
  dateParameterType,
  ordinalParameterType,
} from "@autometa/cucumber-expressions";
import { CucumberExpression } from "@cucumber/cucumber-expressions";
import type { RunnerStepsSurface } from "@autometa/runner";

import { Given, When, Then, ensure } from "../runner";
import {
  dayMonthYearDateParameterType,
  priorityParameterType,
} from "../parameter-types";
import { describeValue } from "../support/describe-value";
import { runIsolatedStep } from "../support/isolated-runner";
import type { IsolatedRunnerState, PlaybookWorld } from "../world";

/*
 * Each "Given a runner ..." step below contains the exact builder code a project
 * would write for that setup. The runner is created lazily so that scenarios can
 * assert on what creating it throws.
 */

type Steps = RunnerStepsSurface<unknown>;

function useRunner(
  world: PlaybookWorld,
  label: string,
  create: () => Steps
): void {
  world.isolated = { label, create, expressions: [] };
}

function isolated(world: PlaybookWorld): IsolatedRunnerState {
  if (!world.isolated) {
    throw new Error("No isolated runner was set up in this scenario");
  }
  return world.isolated;
}

function createdRunner(world: PlaybookWorld): Steps {
  const state = isolated(world);
  if (!state.steps) {
    state.steps = state.create();
  }
  return state.steps;
}

function splitNames(list: string): string[] {
  return list
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

Given("a runner built without the preset", (world) => {
  useRunner(world, "no preset", () => CucumberRunner.builder().steps());
});

Given("a runner built with the preset", (world) => {
  useRunner(world, "preset", () =>
    CucumberRunner.builder().parameterTypes(autometaParameterTypes).steps()
  );
});

Given(
  "a runner that cherry-picks the date and ordinal definitions next to its own priority type",
  (world) => {
    useRunner(world, "cherry-picked", () =>
      CucumberRunner.builder()
        .parameterTypes([
          dateParameterType,
          ordinalParameterType,
          priorityParameterType,
        ])
        .steps()
    );
  }
);

Given(
  "a runner that registers the preset and then its own date type",
  (world) => {
    useRunner(world, "preset + own date", () =>
      CucumberRunner.builder()
        .parameterTypes(autometaParameterTypes)
        .parameterTypes([dayMonthYearDateParameterType])
        .steps()
    );
  }
);

Given(
  "a runner that registers its own date type and then the preset",
  (world) => {
    useRunner(world, "own date + preset", () =>
      CucumberRunner.builder()
        .parameterTypes([
          dayMonthYearDateParameterType,
          ...autometaParameterTypes,
        ])
        .steps()
    );
  }
);

Given("a runner that swaps the preset's date type for its own", (world) => {
  useRunner(world, "preset with own date", () =>
    CucumberRunner.builder()
      .parameterTypes([
        ...autometaParameterTypes.filter(
          (definition) => definition.name !== "date"
        ),
        dayMonthYearDateParameterType,
      ])
      .steps()
  );
});

Given("it defines the step {string}", (expression, world) => {
  isolated(world).expressions.push(expression);
});

When("the runner is created", (world) => {
  const state = isolated(world);
  try {
    state.steps = state.create();
  } catch (error) {
    state.creationError = error;
  }
});

When("it runs the step {string}", async (stepText, world) => {
  const state = isolated(world);
  state.outcome = await runIsolatedStep(
    createdRunner(world),
    state.expressions,
    stepText
  );
});

Then("it knows the parameter types {string}", (names, world) => {
  const steps = createdRunner(world);
  for (const name of splitNames(names)) {
    ensure(steps.lookupParameterType(name), {
      label: `{${name}}`,
    }).toBeDefined();
  }
});

Then("it does not know the parameter types {string}", (names, world) => {
  const steps = createdRunner(world);
  for (const name of splitNames(names)) {
    ensure(steps.lookupParameterType(name), {
      label: `{${name}}`,
    }).toBeUndefined();
  }
});

Then("creating it fails with {string}", (message, world) => {
  const { creationError } = isolated(world);
  ensure(creationError).toBeInstanceOf(Error);
  ensure((creationError as Error).message).toBe(message);
});

Then("the step passes", (world) => {
  const { outcome, label } = isolated(world);
  ensure(outcome?.error, { label: `${label} error` }).toBeUndefined();
  ensure(outcome?.status).toBe("passed");
});

Then("the step receives:", (world) => {
  const { outcome } = isolated(world);
  const expected = world.runtime
    .requireTable("horizontal", { coerce: false })
    .records<{ type: string; value: string }>()
    .map(({ type, value }) => ({ type, shown: value }));
  ensure(outcome?.status).toBe("passed");
  ensure((outcome?.args ?? []).map(describeValue)).toStrictEqual(expected);
});

Then("the scenario fails with {string}", (fragment, world) => {
  const { outcome } = isolated(world);
  ensure(outcome?.status).toBe("failed");
  ensure(outcome?.args, { label: "handler arguments" }).toBeUndefined();
  ensure(outcome?.error ?? "").toContain(fragment);
});

Then("the failure suggests the close match {string}", (suggestion, world) => {
  ensure(isolated(world).outcome?.error ?? "").toContain(`- ${suggestion}`);
});

Then(
  "compiling {string} against it fails with {string}",
  (expression, fragment, world) => {
    const steps = createdRunner(world);
    let failure: unknown;
    try {
      new CucumberExpression(expression, steps.parameterRegistry);
    } catch (error) {
      failure = error;
    }
    ensure(failure).toBeInstanceOf(Error);
    ensure((failure as Error).message).toContain(fragment);
  }
);
