import { describe, expect, it } from "vitest";

import { autometa } from "../index";

type ConfigHook = (config: { esbuild?: unknown }) => { esbuild?: { target?: string } } | null | undefined;

const configOf = (user: { esbuild?: unknown }): ReturnType<ConfigHook> =>
  (autometa() as unknown as { config: ConfigHook }).config(user);

/**
 * Whether a standard decorator in a step file compiles is up to the Vite the project has: esbuild lowers decorators from
 * 0.21 (Vite 5.3 and later), and this package is built and tested against an older Vite. The plugin's part is the target
 * it asks for, checked here; `examples/standard-decorators` runs a decorated step file under a current Vitest.
 */
describe("vitest plugin and standard decorators", () => {
  it("lowers decorators by giving Vite's compiler a target below them", () => {
    expect(configOf({})).toEqual({ esbuild: { target: "es2022" } });
  });

  it("adds the target to an esbuild section that sets none", () => {
    expect(configOf({ esbuild: { jsx: "automatic" } })).toEqual({ esbuild: { target: "es2022" } });
  });

  it("keeps the target a project sets", () => {
    expect(configOf({ esbuild: { target: "es2020" } })).toBeUndefined();
  });

  it("leaves the compiler alone when the project turns it off", () => {
    expect(configOf({ esbuild: false })).toBeUndefined();
  });
});
