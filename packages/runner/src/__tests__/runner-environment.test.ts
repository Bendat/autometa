import { describe, expect, it } from "vitest";

import { createRunner } from "../index";

interface TestWorld {
	readonly counter: number;
}

const greeting = {
	name: "greeting",
	pattern: /hello|hi/,
	transform: (value: unknown) => String(value ?? "").toUpperCase(),
};

const farewell = {
	name: "farewell",
	pattern: /bye|later/,
	transform: (value: unknown) => String(value ?? "").toUpperCase(),
};

describe("a runner environment", () => {
	it("defines several parameter types at once and returns the registry they went into", () => {
		const runner = createRunner<TestWorld>({ registerDefaultParameterTypes: false });

		const registry = runner.defineParameterTypes(greeting, farewell);

		expect(registry).toBe(runner.parameterRegistry);
		expect(runner.lookupParameterType("greeting")).toBeDefined();
		expect(runner.lookupParameterType("farewell")).toBeDefined();
	});

	it("defines a list of parameter types", () => {
		const runner = createRunner<TestWorld>({ registerDefaultParameterTypes: false });

		const registry = runner.defineParameterTypesFromList([greeting, farewell]);

		expect(registry).toBe(runner.parameterRegistry);
		expect(runner.lookupParameterType("greeting")).toBeDefined();
		expect(runner.lookupParameterType("farewell")).toBeDefined();
	});

	it("defines the parameter types it was created with", () => {
		const runner = createRunner<TestWorld>({
			registerDefaultParameterTypes: false,
			parameterTypes: [greeting],
		});

		expect(runner.lookupParameterType("greeting")).toBeDefined();
		expect(runner.lookupParameterType("number")).toBeUndefined();
	});

	it("registers the default parameter types when asked, after leaving them out", () => {
		const runner = createRunner<TestWorld>({ registerDefaultParameterTypes: false });
		expect(runner.lookupParameterType("number")).toBeUndefined();

		runner.registerDefaultParameterTypes();

		expect(runner.lookupParameterType("number")).toBeDefined();
	});

	it("reads the plan through getPlan, as the plan stands when it is asked", () => {
		const runner = createRunner<TestWorld>();
		expect(runner.getPlan().root.children).toHaveLength(0);

		runner.feature("A feature", () => undefined);

		const plan = runner.getPlan();
		expect(plan.root.children.map((child) => child.name)).toEqual(["A feature"]);
		expect(runner.context.plan.root.children).toHaveLength(1);
	});

	it("exposes the registry adapter the context reads parameter types through", () => {
		const runner = createRunner<TestWorld>({ registerDefaultParameterTypes: false });
		runner.defineParameterType(greeting);

		const adapter = runner.context.parameterRegistryAdapter;

		expect(adapter.registry).toBe(runner.parameterRegistry);
		expect(adapter.lookupByTypeName("greeting")).toBe(runner.lookupParameterType("greeting"));
	});

	describe("hooks", () => {
		const hookNames = [
			"beforeFeature",
			"afterFeature",
			"beforeRule",
			"afterRule",
			"beforeScenario",
			"afterScenario",
			"beforeScenarioOutline",
			"afterScenarioOutline",
			"beforeStep",
			"afterStep",
		] as const;

		it.each(hookNames)("registers %s from a handler alone", (name) => {
			const runner = createRunner<TestWorld>();
			const before = runner.getPlan().hooksById.size;

			const definition = runner[name](() => undefined);

			expect(definition).toBeDefined();
			expect(runner.getPlan().hooksById.size).toBe(before + 1);
		});

		it.each(hookNames)("registers %s with a description and options", (name) => {
			const runner = createRunner<TestWorld>();

			const definition = runner[name]("what it does", () => undefined, { tags: ["@api"] });

			expect(definition.description).toBe("what it does");
			expect(definition.options.tags).toEqual(["@api"]);
		});

		it("hands back the same wrapper for the same underlying hook", () => {
			const runner = createRunner<TestWorld>();

			expect(runner.beforeScenario).toBe(runner.beforeScenario);
			expect(runner.beforeScenario).not.toBe(runner.afterScenario);
		});
	});
});
