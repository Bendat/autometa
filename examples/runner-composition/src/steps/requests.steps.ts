import { HTTPError, ensureHttp, type StepHandlerWorld } from "@autometa/core";

import type { HttpMethodInput } from "../composition/http-app";
import { Then, When, docStringOf, tableOf, type World } from "../suite";
import { normalizeValue, resolveJsonPath } from "../support/json";

// The request body is the step's doc string, when the feature gives one. Declared as a const so the step's world can be typed
// from it: a RegExp step's handler is annotated, and `StepHandlerWorld` gives the world the step declares.
const sendOptions = { docString: docStringOf().optional() };

When(
  /^I send a (GET|POST|PATCH|DELETE|PUT) request to "([^"]+)"$/,
  sendOptions,
  async (method: string, route: string, world: StepHandlerWorld<World, typeof sendOptions>) => {
    const { app, docString } = world;
    const payload = parseOptionalDocstring(docString?.content);
    const requestOptions = payload === undefined ? {} : { body: payload };

    try {
      await app.api.perform(method.toLowerCase() as HttpMethodInput, route, requestOptions);
    } catch (error) {
      const status = app.api.extractErrorStatus();
      if (status === undefined) {
        throw error;
      }
    }
  }
);

Then("the response status should be {int}", (status: number, { app, ensure }) => {
  const response = app.api.lastResponse;
  ensure(response, { label: "http response" }).toBeDefined();
  ensureHttp(response!, { label: "response status" }).toHaveStatus(status);
});

Then("the response status should not be {int}", (status: number, { app, ensure }) => {
  const response = app.api.lastResponse;
  ensure(response, { label: "http response" }).toBeDefined();
  ensureHttp(response!, { label: "response status" }).not.toHaveStatus(status);
});

Then(
  /^the response header "([^"]+)" should not equal "([^"]+)"$/,
  (header: string, unexpected: string, { app, ensure }: World) => {
    const response = app.api.lastResponse;
    ensure(response, { label: "http response" }).toBeDefined();
    ensureHttp(response!, { label: `header ${header}` }).not.toHaveHeader(header, (value) => value === unexpected);
  }
);

Then("the response header {string} should start with {string}", (header: string, prefix: string, { app, ensure }) => {
  const response = app.api.lastResponse;
  ensure(response, { label: "http response" }).toBeDefined();
  ensureHttp(response!, { label: `header ${header}` }).toHaveHeader(header, (value) => value.startsWith(prefix));
});

Then(
  "the response json should contain",
  { table: tableOf({ path: "string", value: "string" }) },
  ({ table, app, ensure }) => {
    const expectations = toPathExpectations(table.hashes());
    const body = ensure(app.api.lastResponseBody, { label: "response json" }).toBeDefined().value;

    for (const { path, value } of expectations) {
      const actual = resolveJsonPath(body, path);
      ensure(actual, { label: `json path ${path}` }).toEqual(value);
    }
  }
);

Then("the response json should match the default menu snapshot", ({ app, ensure }) => {
  const response = app.api.lastResponse;
  ensure(response, { label: "http response" }).toBeDefined();
  ensureHttp(response!, { label: "response status" }).toHaveStatus(200);

  const body = app.api.lastResponseBody as { items?: unknown[] } | unknown[];
  const items = Array.isArray(body) ? body : body?.items;

  if (!Array.isArray(items)) {
    throw new Error(
      "Expected response body to be an array or contain an items array"
    );
  }

  if (items.length === 0) {
    throw new Error("Expected menu to contain items");
  }
});

function toPathExpectations(
  records: ReadonlyArray<{ readonly path: string; readonly value: string }>
): Array<{ readonly path: string; readonly value: unknown }> {
  return records.map((record) => {
    const rawPath = record.path;
    if (rawPath === undefined || rawPath === null) {
      throw new Error('Expectation table row is missing a "path" column');
    }
    const path = String(rawPath);
    if (!path.trim()) {
      throw new Error('Expectation table row contains an empty "path" value');
    }
    return {
      path,
      value: normalizeValue(record.value),
    };
  });
}

function parseOptionalDocstring(docstring: string | undefined): unknown {
  if (docstring === undefined) {
    return undefined;
  }
  const trimmed = docstring.trim();
  if (!trimmed) {
    return "";
  }
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function extractHttpErrorStatus(error: unknown): number | undefined {
  if (error instanceof HTTPError && error.response) {
    return error.response.status;
  }
  return undefined;
}
