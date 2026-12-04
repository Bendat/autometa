import { describe, expect, it } from "vitest";

import { App, createRunnerBuilder } from "../create-runner-builder";

interface BaseWorld {
	value: number;
}

describe("App.compositionRoot with an existing base app", () => {
	it("returns the composed app, not the app registered by the base factory", async () => {
		class BaseApp {
			readonly kind = "base";
		}
		class RootApp {
			readonly kind = "root";
		}

		const root = createRunnerBuilder<BaseWorld>()
			.withWorld({ value: 1 })
			.app(App.compositionRoot(BaseApp))
			.derivable();
		const group = root.group("sales").extendApp(App.compositionRoot(RootApp));

		const plan = group.steps().getPlan();
		const scope = plan.root.children[0] ?? plan.root;
		const world = (await plan.worldFactory?.({ scope })) as
			| { app?: unknown }
			| undefined;
		expect(world?.app).toBeInstanceOf(RootApp);

		// The base builder still produces its own app.
		const basePlan = root.steps().getPlan();
		const baseWorld = (await basePlan.worldFactory?.({
			scope: basePlan.root,
		})) as { app?: unknown } | undefined;
		expect(baseWorld?.app).toBeInstanceOf(BaseApp);
	});

	it("still honours an app registered by setup", async () => {
		class BaseApp {}
		class SetupApp {}
		class Ignored {}

		const builder = createRunnerBuilder<BaseWorld>()
			.withWorld({ value: 1 })
			.app(App.compositionRoot(BaseApp))
			.extendApp(
				App.compositionRoot(Ignored, {
					setup: async (compose) => {
						await compose.registerApp(SetupApp);
					},
				})
			);

		const plan = builder.steps().getPlan();
		const world = (await plan.worldFactory?.({ scope: plan.root })) as
			| { app?: unknown }
			| undefined;
		expect(world?.app).toBeInstanceOf(SetupApp);
	});
});
