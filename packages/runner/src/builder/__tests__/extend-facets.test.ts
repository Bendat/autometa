import { describe, expect, expectTypeOf, it } from "vitest";

import {
	createRunnerBuilder,
	type DefaultEnsureFacets,
	type RunnerBuilder,
} from "../create-runner-builder";

interface BaseWorld {
	value: number;
}

describe("extendWorld / extendApp preserve ensure facets", () => {
	const plugins = {
		demo: () => (world: BaseWorld) => ({ value: world.value }),
	};

	it("keeps the Facets generic and the runtime ensure factory", () => {
		const base = createRunnerBuilder<BaseWorld>()
			.withWorld({ value: 3 })
			.assertionPlugins(plugins);

		const extendedWorld = base.extendWorld<{ extra: string }>({ extra: "x" });
		const extendedApp = extendedWorld.extendApp({ name: "app" });

		const worldSteps = extendedWorld.steps();
		const appSteps = extendedApp.steps();

		// The facets type argument must survive both calls unchanged (it used to
		// be reset to the default, forcing `.assertionPlugins()` to be re-called).
		type FacetsOf<B> = B extends RunnerBuilder<unknown, never, infer F> ? F : never;
		expectTypeOf<FacetsOf<typeof extendedWorld>>().toEqualTypeOf<
			FacetsOf<typeof base>
		>();
		expectTypeOf<FacetsOf<typeof extendedApp>>().toEqualTypeOf<
			FacetsOf<typeof base>
		>();
		expectTypeOf<FacetsOf<typeof base>>().not.toEqualTypeOf<DefaultEnsureFacets>();
		expectTypeOf(worldSteps.ensure.demo).not.toBeNever();

		const world = { value: 3, extra: "x" };
		const viaWorld = worldSteps.ensure(world) as unknown as {
			demo: { value: number };
		};
		expect(viaWorld.demo.value).toBe(3);
		const viaApp = appSteps.ensure(world) as unknown as {
			demo: { value: number };
		};
		expect(viaApp.demo.value).toBe(3);
	});

});
