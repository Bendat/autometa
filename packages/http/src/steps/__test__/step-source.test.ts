import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { getRegistry, readPack } from "@autometa/suite-tree";
import { afterEach, describe, expect, it } from "vitest";

import { HttpStepsError } from "../errors";
import { defineHttpSteps, httpOutcomeSteps, httpSteps } from "../index";

/**
 * Where a step of a mapped pack is said to be (K3). A mapping lives in the project's own file, so that file and the line
 * of its `defineHttpSteps(` call are the step's location: what `autometa steps` lists, what AM2101 suggests and what a
 * failure names. The HTTP package registers the steps on the project's behalf, so none of its own frames is the answer.
 */
const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A project folder (a private package, so its files are the user's) holding `mapping.cjs`, which defines the pack with the function it is handed. */
function projectWithMapping(body: string): { readonly file: string; readonly define: (...args: unknown[]) => unknown } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "autometa-mapped-step-source-")));
  scratch.push(dir);
  const app = join(dir, "app");
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "cafe-app", private: true }));
  const file = join(app, "mapping.cjs");
  writeFileSync(file, body);
  return { file, define: createRequire(join(app, "x.cjs"))("./mapping.cjs").define };
}

const GOOD = [
  "exports.define = (defineHttpSteps, config) => {",
  "  // a comment, so the call is not on line 2",
  '  return defineHttpSteps("cafe-mapped", config);',
  "};",
  "",
].join("\n");

const config = {
  responses: { order: "Place Order" },
  actions: { "I place an order": { request: "POST /orders", storeAs: "order" } },
  checks: { "the order was placed": { response: "order", status: 201 } },
};

describe("where a mapped step is", () => {
  it("is the mapping file and the line of its defineHttpSteps call", () => {
    const project = projectWithMapping(GOOD);
    const pack = project.define(defineHttpSteps, config);
    const steps = readPack(pack)?.steps ?? [];
    expect(steps.map((step) => step.expression)).toEqual(["I place an order", "the order was placed"]);
    for (const step of steps) {
      expect(step.source).toMatchObject({ file: project.file, line: 3 });
    }
  });

  it("is the mapping file for the `with(...)` copy of a mapped pack as well", () => {
    const project = projectWithMapping(GOOD);
    const pack = project.define(defineHttpSteps, { ...config, clients: ["adminApi"] }) as { with(options: { http: string }): unknown };
    const steps = readPack(pack.with({ http: "adminApi" }))?.steps ?? [];
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      expect(step.source).toMatchObject({ file: project.file, line: 3 });
    }
  });

  it("names the mapping file in a failure of the definition", () => {
    const project = projectWithMapping(GOOD);
    const error = (() => {
      try {
        project.define(defineHttpSteps, { ...config, actions: { "I place an order": { request: "POST /orders", storeAs: "oder" } } });
      } catch (caught) {
        return caught;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(HttpStepsError);
    expect((error as HttpStepsError).location).toBe(`${project.file.replace(/\\/g, "/")}:3`);
  });

  it("is shown relative to the project root, with `/`, when the mapping is inside it", () => {
    const project = projectWithMapping(GOOD);
    const registry = getRegistry();
    const installed = registry.envContext;
    registry.envContext = { root: dirname(project.file), environment: "default", requirements: {}, onMissing: "skip" };
    try {
      const error = (() => {
        try {
          project.define(defineHttpSteps, { ...config, actions: { "I place an order": { request: "POST /orders", storeAs: "oder" } } });
        } catch (caught) {
          return caught;
        }
        return undefined;
      })();
      expect((error as HttpStepsError).location).toBe("mapping.cjs:3");
      expect((error as HttpStepsError).message).toContain("mapping.cjs:3: 'I place an order': unknown storeAs");
    } finally {
      registry.envContext = installed as never;
    }
  });

  it("stays inside the package for the packs the package itself ships", () => {
    for (const pack of [httpSteps, httpOutcomeSteps]) {
      const steps = readPack(pack)?.steps ?? [];
      expect(steps.length).toBeGreaterThan(0);
      for (const step of steps) {
        expect(step.source?.file?.replace(/\\/g, "/")).toMatch(/packages\/http\/(src|dist)\//);
      }
    }
  });
});
