import * as dtoPackage from "@autometa/dto-builder";
import * as eventsPackage from "@autometa/events";
import * as envPackage from "@autometa/env";
import * as gherkinPackage from "@autometa/gherkin";
import * as httpEnvelopesPackage from "@autometa/http/envelopes";
import * as httpStepsPackage from "@autometa/http/steps";
import * as openapiPackage from "@autometa/openapi";
import * as openapiGeneratePackage from "@autometa/openapi/generate";
import * as openapiRunnerPackage from "@autometa/openapi/runner";
import { describe, expect, it } from "vitest";

import * as dto from "../dto";
import * as env from "../env";
import * as events from "../events";
import * as gherkin from "../gherkin";
import * as httpEnvelopes from "../http-envelopes";
import * as httpSteps from "../http-steps";
import * as openapi from "../openapi";
import * as openapiGenerate from "../openapi-generate";
import * as openapiRunner from "../openapi-runner";

/**
 * A project imports only from `@autometa/autometa` (D-138). Each of these subpaths is the whole of one package, so what
 * a project imported from `@autometa/<name>` it now imports from `@autometa/autometa/<name>`, the same values.
 */
const mirrors: ReadonlyArray<readonly [string, Record<string, unknown>, Record<string, unknown>]> = [
  ["@autometa/autometa/dto", dto, dtoPackage],
  ["@autometa/autometa/env", env, envPackage],
  ["@autometa/autometa/events", events, eventsPackage],
  ["@autometa/autometa/gherkin", gherkin, gherkinPackage],
  ["@autometa/autometa/http/envelopes", httpEnvelopes, httpEnvelopesPackage],
  ["@autometa/autometa/http/steps", httpSteps, httpStepsPackage],
  ["@autometa/autometa/openapi", openapi, openapiPackage],
  ["@autometa/autometa/openapi/generate", openapiGenerate, openapiGeneratePackage],
  ["@autometa/autometa/openapi/runner", openapiRunner, openapiRunnerPackage],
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
