import * as envPackage from "@autometa/env";
import * as gherkinPackage from "@autometa/gherkin";
import * as httpStepsPackage from "@autometa/http/steps";
import * as openapiPackage from "@autometa/openapi";
import { describe, expect, it } from "vitest";

import * as env from "../env";
import * as gherkin from "../gherkin";
import * as httpSteps from "../http-steps";
import * as openapi from "../openapi";

/**
 * A project imports only from `@autometa/autometa` (D-138). Each of these subpaths is the whole of one package, so what
 * a project imported from `@autometa/<name>` it now imports from `@autometa/autometa/<name>`, the same values.
 */
const mirrors: ReadonlyArray<readonly [string, Record<string, unknown>, Record<string, unknown>]> = [
  ["@autometa/autometa/env", env, envPackage],
  ["@autometa/autometa/gherkin", gherkin, gherkinPackage],
  ["@autometa/autometa/http/steps", httpSteps, httpStepsPackage],
  ["@autometa/autometa/openapi", openapi, openapiPackage],
];

describe.each(mirrors)("%s", (_name, subpath, source) => {
  it("exports every value of its package, and the same value", () => {
    expect(Object.keys(subpath).sort()).toEqual(Object.keys(source).sort());
    expect(Object.keys(source).length).toBeGreaterThan(0);
    for (const [name, value] of Object.entries(source)) {
      expect(subpath[name], name).toBe(value);
    }
  });
});
