import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runInThisContext } from "node:vm";
import { afterAll, describe, expect, it } from "vitest";

import { createRunnerBuilder, type RunnerStepsSurface } from "../create-runner-builder";

interface World {
	value: number;
}
type Env = RunnerStepsSurface<World>;

/** An absolute project path in the host's own form (`C:\\...\\virtual\\project` on Windows), not a hard-coded POSIX one. It is outside the repository, whose packages are skipped as Autometa's own. */
const projectFile = (...parts: string[]): string => resolve(tmpdir(), "virtual", "project", ...parts);

/** A step file compiled under a project file name, because this test file is skipped as Autometa's own. */
const userFile = (file: string, body: string): ((env: Env) => void) =>
	runInThisContext(`(function (env) {\n${body}\n})`, { filename: file }) as (env: Env) => void;

describe("a step definition's source is the user's step file", () => {
	const menuFile = projectFile("src", "steps", "menu.steps.ts");
	const salesFile = projectFile("src", "groups", "sales.steps.ts");

	it("through a steps environment: file and line of the Given call", () => {
		const env = createRunnerBuilder<World>().steps();
		userFile(
			menuFile,
			`env.Given("the menu is open", () => undefined);

env.When("a customer orders", () => undefined);
env.BeforeScenario("reset", () => undefined);`
		)(env);
		const plan = env.getPlan();
		expect(plan.root.steps.map((step) => step.source)).toEqual([
			expect.objectContaining({ file: menuFile, line: 2 }),
			expect.objectContaining({ file: menuFile, line: 4 }),
		]);
		expect(plan.root.hooks[0]?.source).toMatchObject({
			file: menuFile,
			line: 5,
		});
	});

	it("through a group environment", () => {
		const group = createRunnerBuilder<World>().derivable().group("sales").steps();
		userFile(salesFile, `env.Then("the till balances", () => undefined);`)(group);
		expect(group.getPlan().root.steps[0]?.source).toMatchObject({
			file: salesFile,
			line: 2,
		});
	});

	describe("when the CLI compiled the step file into its cache", () => {
		const base = realpathSync(mkdtempSync(join(tmpdir(), "autometa-runner-bundle-")));
		afterAll(() => rmSync(base, { recursive: true, force: true }));

		it("maps the bundle position back to the source file", () => {
			const folder = join(base, "node_modules", ".cache", "autometa", "modules", "cjs");
			mkdirSync(folder, { recursive: true });
			// Generated line 3 is line 41 of src/steps/menu.steps.ts.
			const map = {
				version: 3,
				sources: ["../../../../../src/steps/menu.steps.ts"],
				sourcesContent: [""],
				names: [],
				mappings: "AAAA;AAAA;AAwCA",
			};
			const inline = `//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString("base64")}`;
			const file = join(folder, "__modules__.cjs");
			writeFileSync(
				file,
				`exports.register = function (env) {\n\n  env.Given("the menu is open", () => undefined);\n};\n${inline}\n`
			);
			const { register } = createRequire(import.meta.url)(file) as { register: (env: Env) => void };
			const env = createRunnerBuilder<World>().steps();
			register(env);
			expect(env.getPlan().root.steps[0]?.source).toMatchObject({
				file: join(base, "src", "steps", "menu.steps.ts"),
				line: 41,
			});
		});
	});
});
