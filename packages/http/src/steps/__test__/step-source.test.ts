import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { sharedState } from "@autometa/errors";
import { getRegistry, readPack } from "@autometa/suite-tree";
import { afterEach, describe, expect, it } from "vitest";

import { HTTPRequest } from "../../http-request";
import { HTTPResponseBuilder } from "../../http-response";
import { HttpStepsError } from "../errors";
import { formatMappedCheckFailure } from "../format-failure";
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

  describe("when the entries are written in the call", () => {
    const INLINE = [
      "exports.define = (defineHttpSteps) => {",
      '  return defineHttpSteps("cafe-inline", {',
      '    responses: { order: "Place Order" },',
      "    actions: {",
      '      // "I place an order" is mentioned in a comment first',
      '      "I place an order": { request: "POST /orders", storeAs: "order" },',
      '      "I cancel the {word}": { request: "DELETE /orders/{word}", args: ["word"], storeAs: "order" },',
      "    },",
      "    checks: {",
      "      'the order was placed': { response: 'order', status: 201 },",
      "    },",
      "  });",
      "};",
      "",
    ].join("\n");
    const lines = { "I place an order": 6, "I cancel the {word}": 7, "the order was placed": 10 };

    it("is each entry's own line", () => {
      const project = projectWithMapping(INLINE);
      const steps = readPack(project.define(defineHttpSteps))?.steps ?? [];
      expect(Object.fromEntries(steps.map((step) => [step.expression, step.source?.line]))).toEqual(lines);
      for (const step of steps) {
        expect(step.source?.file).toBe(project.file);
      }
    });

    it("is found in a file written with CRLF line ends", () => {
      const project = projectWithMapping(INLINE.replace(/\n/g, "\r\n"));
      const steps = readPack(project.define(defineHttpSteps))?.steps ?? [];
      expect(Object.fromEntries(steps.map((step) => [step.expression, step.source?.line]))).toEqual(lines);
      expect(steps.find((step) => step.expression === "I place an order")?.source?.column).toBe(7);
    });

    it("is the entry's line in a refusal of that entry", () => {
      const project = projectWithMapping(INLINE.replace('request: "DELETE /orders/{word}", args: ["word"], storeAs: "order"', 'request: "DELETE /orders/{word}", args: ["word"], storeAs: "oder"'));
      let error: unknown;
      try {
        project.define(defineHttpSteps);
      } catch (caught) {
        error = caught;
      }
      expect((error as HttpStepsError).location).toBe(`${project.file.replace(/\\/g, "/")}:7`);
    });
  });

  it("is the mapping file for the `with(...)` copy of a mapped pack as well", () => {
    const project = projectWithMapping(GOOD);
    const pack = project.define(defineHttpSteps, { ...config, clients: ["backOffice"] }) as { with(options: { http: string }): unknown };
    const steps = readPack(pack.with({ http: "backOffice" }))?.steps ?? [];
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      expect(step.source).toMatchObject({ file: project.file, line: 3 });
    }
  });

  it("names the calling file and line when a copy made by with(...) refuses an unknown key", () => {
    // The copy is made in a second project file, so the refusal names that call and not the line that defined the pack.
    const project = projectWithMapping(GOOD);
    const caller = join(dirname(project.file), "retarget.cjs");
    writeFileSync(
      caller,
      ["exports.retarget = (pack) => {", "  // the copy is made on line 3", '  return pack.with({ htpp: "orders" });', "};", ""].join("\n")
    );
    const retarget = createRequire(project.file)("./retarget.cjs").retarget as (pack: unknown) => unknown;
    const pack = project.define(defineHttpSteps, config);
    let error: unknown;
    try {
      retarget(pack);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(HttpStepsError);
    expect((error as HttpStepsError).message).toMatch(/^AM4501: .*retarget\.cjs:3: .*unknown key "htpp" in the options/);
    expect((error as HttpStepsError).message).not.toContain("mapping.cjs");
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

  describe("when the project's root is not the working folder", () => {
    // `@autometa/project` records the root before a project's step files are imported; the tree's env context comes later.
    const recorded = sharedState<{ readonly root: string }>("@autometa/project/root", 2, "@autometa/project");
    afterEach(() => {
      recorded.clear();
    });
    const badMapping = { ...config, actions: { "I place an order": { request: "POST /orders", storeAs: "oder" } } };
    const tryDefine = (project: ReturnType<typeof projectWithMapping>): HttpStepsError => {
      try {
        project.define(defineHttpSteps, badMapping);
      } catch (caught) {
        return caught as HttpStepsError;
      }
      throw new Error("the mapping was accepted");
    };

    it("shows the location of an error raised while the mapping is imported from that root", () => {
      const project = projectWithMapping(GOOD);
      expect(process.cwd()).not.toBe(dirname(project.file));
      recorded.set({ root: dirname(project.file) });
      const error = tryDefine(project);
      expect(error.location).toBe("mapping.cjs:3");
      expect(error.message).toContain("mapping.cjs:3: 'I place an order': unknown storeAs");
    });

    it("shows the location of a failed mapped check from that root, though the mapping was defined before it was known", async () => {
      const project = projectWithMapping(GOOD);
      const pack = project.define(defineHttpSteps, config);
      const site = readPack(pack)?.steps[0]?.source;
      expect(site?.file).toBe(project.file);
      // The root becomes known after the mapping was defined, as `registry.envContext` is when the entry is finished.
      recorded.set({ root: dirname(project.file) });
      const request = new HTTPRequest({ method: "POST", baseUrl: "https://ex.test", route: ["orders"] });
      const response = HTTPResponseBuilder.create().status(201).request(request).data("{}").build();
      const text = await formatMappedCheckFailure({
        mappingLocation: `${project.file}:3`,
        phrase: "Place Order",
        summary: "must have status 200",
        detail: "expected status 200, received 201",
        response,
      });
      expect(text).toContain("mapped in mapping.cjs:3 → response 'Place Order'");
    });

    it("shows a location that is outside the root as it is", () => {
      const project = projectWithMapping(GOOD);
      recorded.set({ root: join(dirname(project.file), "elsewhere") });
      expect(tryDefine(project).location).toBe(`${project.file.replace(/\\/g, "/")}:3`);
    });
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
