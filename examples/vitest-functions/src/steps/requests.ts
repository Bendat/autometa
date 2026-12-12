import { Then, When, docStringOf, tableOf } from "../suite";
import { extractErrorStatus, performRequest } from "../utils/http";
import { toPathExpectations } from "../utils/assertions";
import type { World } from "../suite";
import type { HttpMethodInput } from "../utils/http";
import type { MenuItem } from "../../../.api/src/types/domain.js";
import { requireResponse } from "../utils/assertions";

When(
  "I send a {httpMethod} request to {string}",
  // The request body is the step's doc string, when the feature gives one.
  { docString: docStringOf().optional() },
  async (method: HttpMethodInput, route: string, world) => {
    const payload = parseOptionalDocstring(world.docString?.content);
    const requestOptions = payload === undefined ? {} : { body: payload };
    try {
      await performRequest(world, method, route, requestOptions);
    } catch (error) {
      const status = extractErrorStatus(world);
      if (status === undefined) {
        throw error;
      }
    }
  }
);

Then(
  "the response status should be {int}",
  (status: number, world: World) => {
    world.ensure(requireResponse(world.app.client)).toHaveStatus(status);
  }
);

Then(
  "the response status should not be {int}",
  (status: number, world: World) => {
    world.ensure(requireResponse(world.app.client)).not.toHaveStatus(status);
  }
);

Then(
  "the response header {string} should start with {string}",
  (header: string, prefix: string, world: World) => {
    world.ensure(requireResponse(world.app.client)).toHaveHeader(header, (value) => value.startsWith(prefix));
  }
);

Then(
  "the response header {string} should not equal {string}",
  (header: string, unexpected: string, world: World) => {
    world.ensure(requireResponse(world.app.client)).not.toHaveHeader(header, (value) => value === unexpected);
  }
);

Then(
  "the response header {string} should equal {string}",
  (header: string, expected: string, world: World) => {
    world.ensure(requireResponse(world.app.client)).toHaveHeader(header, (value) => value === expected);
  }
);

Then(
  "the response json should contain",
  { table: tableOf({ path: "string", value: "string" }) },
  (world) => {
    const expectations = toPathExpectations(world.table.hashes());
    world.ensure.json.contains(expectations);
  }
);

Then(
  "the response json should contain an array at path {string}",
  (path: string, world: World) => {
    world.ensure.json.array(path);
  }
);

Then(
  "the response json should match the default menu snapshot",
  (world: World) => {
    world.ensure(requireResponse(world.app.client)).toHaveStatus(200);
    const body = world.app.client.lastResponseBody as { items?: unknown[] } | unknown[];

    const items = Array.isArray(body) ? body : body?.items;

    if (!Array.isArray(items)) {
      throw new Error("Expected response body to be an array or contain an items array");
    }

    if (items.length === 0) {
      throw new Error("Expected menu to contain items");
    }

    const menuSnapshot = items.filter(isMenuItem) as MenuItem[];
    world.state.menuSnapshot = menuSnapshot;
  }
);

// A RegExp step: its group arrives as a string, then the world.
Then(
  /^each recipe should include fields (.+)$/,
  (fieldsRaw: string, world: World) => {
    const matches = Array.from(fieldsRaw.matchAll(/"([^"]+)"/g))
      .map(([, field]) => field)
      .filter((field): field is string => typeof field === "string" && field.length > 0);

    if (matches.length === 0) {
      throw new Error(`Expected at least one quoted field name in: ${fieldsRaw}`);
    }

    const body = world.app.client.lastResponseBody as { recipes?: unknown } | undefined;
    if (!body || typeof body !== "object") {
      throw new Error("Expected response body to be an object containing recipes");
    }

    const recipes = (body as { recipes?: unknown }).recipes;
    if (!Array.isArray(recipes)) {
      throw new Error('Expected response body to include a "recipes" array');
    }

    for (const recipe of recipes) {
      if (!recipe || typeof recipe !== "object") {
        throw new Error("Each recipe should be represented as an object");
      }
      for (const field of matches) {
        if (!(field in (recipe as Record<string, unknown>))) {
          throw new Error(`Recipe is missing expected field: ${field}`);
        }
      }
    }
  }
);

function isMenuItem(value: unknown): value is MenuItem {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Partial<MenuItem>;
  return typeof candidate.name === "string" && typeof candidate.price === "number";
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
