import { runInThisContext } from "node:vm";
import { describe, expect, it } from "vitest";
import type { ScopePlan } from "@autometa/scopes";

import {
	createRunnerBuilder,
	type RunnerStepsSurface,
} from "../create-runner-builder";

interface BaseWorld {
	value: number;
}

type Env = RunnerStepsSurface<BaseWorld>;

/**
 * Step and hook definitions record the call site that registered them, and the
 * recorder skips frames from this package. To exercise source handling the way
 * a user project would, registrations are made from scripts compiled under a
 * virtual project file name.
 */
function registrar(file: string, body: string): (env: Env) => void {
	return runInThisContext(`(function (env) {\n${body}\n})`, {
		filename: file,
	}) as (env: Env) => void;
}

function expressions(plan: ScopePlan<BaseWorld>): string[] {
	return plan.root.steps.map((step) => String(step.expression));
}

const installCommonSteps = registrar(
	"/virtual/project/common.steps.ts",
	`env.Given("the common steps are loaded", () => undefined);
env.BeforeScenario("common setup", () => undefined);`
);

describe("group environments inherit root steps and hooks", () => {
	it("exposes steps registered on the root environment in the group plan", () => {
		const root = createRunnerBuilder<BaseWorld>().derivable();
		const rootSteps = root.steps();
		rootSteps.Given("a root step", () => undefined);

		const groupSteps = root.group("sales").steps();
		groupSteps.Given("a group step", () => undefined);

		const plan = groupSteps.getPlan();
		expect(expressions(plan).sort()).toEqual(["a group step", "a root step"]);
		expect(plan.stepsById.size).toBe(2);
		// the root environment is unaffected
		expect(expressions(rootSteps.getPlan())).toEqual(["a root step"]);
	});

	it("picks up root steps registered after the group environment was created", () => {
		const root = createRunnerBuilder<BaseWorld>().derivable();
		const groupSteps = root.group("sales").steps();
		expect(groupSteps.getPlan().stepsById.size).toBe(0);

		root.steps().Given("a late root step", () => undefined);

		expect(expressions(groupSteps.getPlan())).toEqual(["a late root step"]);
	});

	it("keeps the registration source of inherited definitions", () => {
		const root = createRunnerBuilder<BaseWorld>().derivable();
		registrar(
			"/virtual/project/autometa/root.steps.ts",
			`env.Given("a root step", () => undefined);
env.BeforeScenario("root hook", () => undefined);`
		)(root.steps());

		const plan = root.group("sales").steps().getPlan();
		const rootPlan = root.steps().getPlan();
		expect(plan.root.steps[0]).toBe(rootPlan.root.steps[0]);
		expect(plan.root.steps[0]?.source?.file).toBe(
			"/virtual/project/autometa/root.steps.ts"
		);
		expect(plan.root.hooks[0]).toBe(rootPlan.root.hooks[0]);
		expect(plan.root.hooks[0]?.source?.file).toBe(
			"/virtual/project/autometa/root.steps.ts"
		);
	});

	it("lists the group's own steps before inherited ones so group definitions win", () => {
		const root = createRunnerBuilder<BaseWorld>().derivable();
		registrar(
			"/virtual/project/root.steps.ts",
			`env.Given("shared text", () => undefined);`
		)(root.steps());
		const groupSteps = root.group("sales").steps();
		registrar(
			"/virtual/project/groups/sales/steps.ts",
			`env.Given("shared text", () => undefined);`
		)(groupSteps);

		const plan = groupSteps.getPlan();
		expect(plan.root.steps.map((step) => step.source?.file)).toEqual([
			"/virtual/project/groups/sales/steps.ts",
			"/virtual/project/root.steps.ts",
		]);
		expect([...plan.stepsById.values()].map((step) => step.source?.file)).toEqual([
			"/virtual/project/groups/sales/steps.ts",
			"/virtual/project/root.steps.ts",
		]);
	});

	it("inherits root hooks exactly once, ordered before group hooks", () => {
		const root = createRunnerBuilder<BaseWorld>().derivable();
		const rootHook = root.steps().BeforeScenario("root hook", () => undefined);
		const groupSteps = root.group("sales").steps();
		const groupHook = groupSteps.BeforeScenario("group hook", () => undefined);

		for (let read = 0; read < 2; read += 1) {
			const plan = groupSteps.getPlan();
			expect(plan.root.hooks.map((hook) => hook.id)).toEqual([
				rootHook.id,
				groupHook.id,
			]);
			expect(plan.hooksById.size).toBe(2);
		}
	});

	it("does not duplicate definitions when an installer is used on both environments", () => {
		const root = createRunnerBuilder<BaseWorld>().derivable();
		installCommonSteps(root.steps());

		const groupSteps = root.group("sales").steps();
		installCommonSteps(groupSteps);

		const plan = groupSteps.getPlan();
		expect(expressions(plan)).toEqual(["the common steps are loaded"]);
		expect(plan.root.hooks).toHaveLength(1);
		expect(plan.stepsById.size).toBe(1);
		expect(plan.hooksById.size).toBe(1);

		// the group keeps its own registration rather than the parent's
		const ownPlan = [...plan.stepsById.values()][0];
		const parentPlan = root.steps().getPlan();
		expect(ownPlan).not.toBe(parentPlan.root.steps[0]);
	});

	it("still inherits when the installer is only used on the root", () => {
		const root = createRunnerBuilder<BaseWorld>().derivable();
		installCommonSteps(root.steps());
		const plan = root.group("sales").steps().getPlan();
		expect(expressions(plan)).toEqual(["the common steps are loaded"]);
		expect(plan.root.hooks).toHaveLength(1);
	});

	it("inherits through nested groups", () => {
		const root = createRunnerBuilder<BaseWorld>().derivable();
		root.steps().Given("root step", () => undefined);
		const sales = root.group("sales");
		sales.steps().Given("sales step", () => undefined);
		const emea = sales.group("emea").steps();
		emea.Given("emea step", () => undefined);

		expect(expressions(emea.getPlan()).sort()).toEqual([
			"emea step",
			"root step",
			"sales step",
		]);
	});

	it("does not leak group steps into siblings or the root", () => {
		const root = createRunnerBuilder<BaseWorld>().derivable();
		const a = root.group("a").steps();
		const b = root.group("b").steps();
		a.Given("only in a", () => undefined);

		expect(expressions(b.getPlan())).toEqual([]);
		expect(expressions(root.steps().getPlan())).toEqual([]);
	});

	it("does not inherit into fork(), which stays an isolated copy", () => {
		const root = createRunnerBuilder<BaseWorld>().derivable();
		root.steps().Given("root step", () => undefined);
		expect(root.fork().steps().getPlan().stepsById.size).toBe(0);
	});

	it("keeps group worlds and parameter registries independent of the parent", () => {
		const root = createRunnerBuilder<BaseWorld>()
			.withWorld({ value: 1 })
			.derivable();
		root.steps().Given("root step", () => undefined);
		const group = root.group("sales").extendWorld({ extra: "x" });
		const plan = group.steps().getPlan();
		const rootPlan = root.steps().getPlan();
		expect(plan.worldFactory).toBeDefined();
		expect(plan.worldFactory).not.toBe(rootPlan.worldFactory);
		expect(plan.parameterRegistry).not.toBe(rootPlan.parameterRegistry);
	});
});
