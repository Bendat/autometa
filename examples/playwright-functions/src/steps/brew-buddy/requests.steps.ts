import { HTTPError } from "@autometa/autometa";

import { Then, When, docStringOf, tableOf, type World } from "../../suite";
import { toPathExpectations } from "../../brew-buddy/domain/ensure/facets";
import type { HttpMethodInput } from "../../brew-buddy/domain/clients/client";
import type { MenuItem } from "../../../../.api/src/types/domain.js";
import { requireResponse } from "../../brew-buddy/domain/ensure/facets";

When(
  "I send a {httpMethod} request to {string}",
  // The request body is the step's doc string, when the feature gives one.
  { docString: docStringOf().optional() },
  async (method: HttpMethodInput, route: string, world) => {
    const payload = parseOptionalDocstring(world.docString?.content);
    try {
      const segments = normalisePath(route);
      const responsePromise = world.app.client.http
        .route(...segments)
        .data(payload)
        .fetchWith(method);

      await world.app.client.history.track(responsePromise);
    } catch (error) {
      // Swallow HTTP errors - status will be checked in Then steps.
      if (error instanceof HTTPError) {
        return;
      }
      throw error;
    }
  }
);

Then("the response status should be {int}", (status: number, world: World) => {
  world.ensure(requireResponse(world)).toHaveStatus(status);
});

Then("the response status should not be {int}", (status: number, world: World) => {
  world.ensure(requireResponse(world)).not.toHaveStatus(status);
});

Then(
  "the response header {string} should start with {string}",
  (header: string, prefix: string, world: World) => {
    world.ensure(requireResponse(world)).toHaveHeader(header, (value: string) => value.startsWith(prefix));
  }
);

// These two are RegExp steps: the groups arrive as strings, then the world.
Then(
  /^the response header "([^"]+)" should not equal "([^"]+)"$/,
  (header: string, unexpected: string, world: World) => {
    world.ensure(requireResponse(world)).not.toHaveHeader(header, (value: string) => value === unexpected);
  }
);

Then(
  /^the response header "([^"]+)" should equal "([^"]+)"$/,
  (header: string, expected: string, world: World) => {
    world.ensure(requireResponse(world)).toHaveHeader(header, (value: string) => value === expected);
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
    world.ensure(requireResponse(world)).toHaveStatus(200);
    const body = world.app.client.history.lastResponseBody as
      | { items?: unknown[] }
      | unknown[];

    const items = Array.isArray(body) ? body : body?.items;

    if (!Array.isArray(items)) {
      throw new Error(
        "Expected response body to be an array or contain an items array"
      );
    }

    if (items.length === 0) {
      throw new Error("Expected menu to contain items");
    }

    const menuSnapshot = items.filter(isMenuItem) as MenuItem[];
    world.state.menuSnapshot = menuSnapshot;
  }
);

// A RegExp step: its group arrives as a string, then the world.
Then(/^each recipe should include fields (.+)$/, (fieldsRaw: string, world: World) => {
  const matches = Array.from(fieldsRaw.matchAll(/"([^"]+)"/g))
    .map(([, field]) => field)
    .filter(
      (field): field is string => typeof field === "string" && field.length > 0
    );

  if (matches.length === 0) {
    throw new Error(`Expected at least one quoted field name in: ${fieldsRaw}`);
  }

  const body = world.app.client.history.lastResponseBody as { recipes?: unknown } | undefined;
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
});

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

function normalisePath(path: string): string[] {
  const trimmed = path.trim();
  if (!trimmed) {
    return [];
  }
  const url = trimmed.startsWith("/") ? trimmed.slice(1) : trimmed;
  return url.split("/").filter(Boolean);
}
