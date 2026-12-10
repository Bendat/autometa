import {
  defineFacet,
  ensureHttp,
  type FacetContext,
  type HTTPResponse,
  type HttpEnsureChain,
  type HttpResponseLike,
  type HeaderExpectation,
  type CacheControlExpectation,
  type StatusExpectation,
} from "@autometa/core";
import type { TableRecord } from "@autometa/core/gherkin";

import { normalizeValue, resolveJsonPath } from "../../../utils/json";
import { toRecipeSlug, type RecipeList, type RecipeSummary } from "../clients/recipe-client";

/**
 * What the facets below read of the suite's world: the `client` fixture of `suite.ts`. A facet says what it needs by
 * typing its context with it (`FacetContext<ClientNeed>`), and the node that declares the facet has to provide it.
 */
export interface ClientNeed {
  readonly app: {
    readonly client: {
      readonly history: {
        readonly lastResponse?: HTTPResponse<unknown> | undefined;
        readonly lastResponseBody?: unknown;
      };
      readonly memory: { resolveRecipeSlug(name: string): string };
    };
  };
}

interface Placeholder {
  readonly __placeholder: "timestamp";
}

type ExpectedValue = unknown | Placeholder;

type PathExpectation = {
  readonly path: string;
  readonly value: ExpectedValue;
};

/** The last response the scenario's client recorded. */
export function requireResponse(world: ClientNeed): HTTPResponse<unknown> {
  const { lastResponse } = world.app.client.history;
  if (!lastResponse) {
    throw new Error("No HTTP response recorded for the current scenario.");
  }
  return lastResponse;
}

interface ResponseAssertions {
  readonly ensure: () => HttpEnsureChain<HttpResponseLike>;
  hasStatus(expectation: StatusExpectation): void;
  hasHeader(name: string, expectation?: HeaderExpectation): void;
  isCacheable(expectation?: CacheControlExpectation): void;
  hasCorrelationId(headerName?: string): void;
}

interface JsonAssertions {
  contains(expectations: Iterable<PathExpectation>): void;
  array(path: string): unknown[];
}

/**
 * `ensure.response.hasStatus(200)` and, with no method of its own for it, `ensure.not.response.hasStatus(404)`. The HTTP
 * chain has its own negation, so the facet hands it `isNot` (a check written by hand).
 */
export const response = defineFacet(
  ({ isNot, world }: FacetContext<ClientNeed>): ResponseAssertions => {
    const label = "http response";
    const chain = (detail?: string): HttpEnsureChain<HttpResponseLike> =>
      ensureHttp(requireResponse(world), {
        label: detail ? `${label} (${detail})` : label,
        negated: isNot,
      });

    return {
      ensure: chain,
      hasStatus(expectation: StatusExpectation) {
        chain(`status ${expectation}`).toHaveStatus(expectation);
      },
      hasHeader(name: string, expectation?: HeaderExpectation) {
        chain(`header ${name}`).toHaveHeader(name, expectation);
      },
      isCacheable(expectation?: CacheControlExpectation) {
        chain("cacheability").toBeCacheable(expectation);
      },
      hasCorrelationId(headerName?: string) {
        chain(`correlation id${headerName ? ` (${headerName})` : ""}`).toHaveCorrelationId(headerName);
      },
    };
  }
);

/** `ensure.json.contains(...)`: the facet's `ensure` is negated under `ensure.not.json`, so it needs no code for that. */
export const json = defineFacet(
  ({ ensure, world }: FacetContext<ClientNeed>): JsonAssertions => {
    const bodyLabel = "response json";
    const ensureBody = () =>
      // IMPORTANT: Negation (`ensure.not.json.*`) should invert the assertions, not the
      // preconditions needed to evaluate them: `ensure.always` is not negated.
      ensure.always(world.app.client.history.lastResponseBody, { label: bodyLabel }).toBeDefined()
        .value;

    return {
      contains(expectations: Iterable<PathExpectation>) {
        const body = ensureBody();
        for (const { path, value } of expectations) {
          const label = `json path ${path}`;
          const resolved = resolveJsonPath(body, path);
          const actual = ensure(resolved, { label }).value;

          if (isTimestampPlaceholder(value)) {
            ensure(typeof actual, { label: `Expected ${path} to be a timestamp string.` }).toStrictEqual("string");
            ensure(String(actual).length > 0, { label: `Expected ${path} to contain a non-empty timestamp.` }).toBeTruthy();
            continue;
          }

          ensure(actual, { label: `Value at path ${path} mismatch.` }).toEqual(value);
        }
      },
      array(path: string) {
        const body = ensureBody();
        const label = `json path ${path}`;
        const resolved = resolveJsonPath(body, path);
        return ensure(resolved, { label }).toBeInstanceOf(Array).value as unknown[];
      },
    };
  }
);

interface RecipeAssertions {
  isRecipeList(value: unknown): asserts value is RecipeList;
  list(): RecipeSummary[];
  doesNotContain(name: string): void;
}

/** `ensure.recipes.doesNotContain("Classic Mocha")`: the recipes of the last response, and the slugs the scenario remembered. */
export const recipes = defineFacet(
  ({ ensure, world }: FacetContext<ClientNeed>): RecipeAssertions => {
    const isRecipeList = (value: unknown): value is RecipeList => {
      if (!value || typeof value !== "object") {
        return false;
      }
      const dict = value as { recipes?: unknown };
      if (!Array.isArray(dict.recipes)) {
        return false;
      }
      return dict.recipes.every((item) => {
        if (!item || typeof item !== "object") {
          return false;
        }
        const recipe = item as Record<string, unknown>;
        return typeof recipe.name === "string";
      });
    };

    const requireList = (): RecipeSummary[] => {
      const body = world.app.client.history.lastResponseBody;
      ensure(isRecipeList(body), { label: "response body is recipe list" }).toBeTruthy();
      return (body as RecipeList).recipes;
    };

    return {
      isRecipeList(value: unknown): asserts value is RecipeList {
        ensure(isRecipeList(value), { label: "response body is recipe list" }).toBeTruthy();
      },
      list() {
        return requireList();
      },
      doesNotContain(name: string) {
        const list = requireList();
        const expectedSlug = world.app.client.memory.resolveRecipeSlug(name);
        const normalizedName = name.trim().toLowerCase();
        const normalizedSlug = expectedSlug.trim().toLowerCase();

        const isPresent = list.some((recipe) => {
          const recipeName = String(recipe.name ?? "");
          const recipeSlug = String(recipe.slug ?? toRecipeSlug(recipeName));
          return (
            recipeName.trim().toLowerCase() === normalizedName ||
            recipeSlug.trim().toLowerCase() === normalizedSlug
          );
        });

        ensure(isPresent, { label: `recipe ${name} present in list` }).toBeFalsy();
      },
    };
  }
);

export function toPathExpectations(records: readonly TableRecord[]): PathExpectation[] {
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

function isTimestampPlaceholder(value: unknown): value is Placeholder {
  return Boolean(
    value &&
      typeof value === "object" &&
      (value as Partial<Placeholder>).__placeholder === "timestamp"
  );
}
