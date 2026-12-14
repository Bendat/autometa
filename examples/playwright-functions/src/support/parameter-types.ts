import { defineParameterType } from "@autometa/autometa";

import type { HttpMethod } from "../brew-buddy/domain/clients/client";
import {
  REGION_EXPECTATIONS,
  normalizeRegion,
  resolveExpectationByBeverage,
  type MenuExpectation,
  type MenuRegion,
} from "../utils/regions";

function caseInsensitivePattern(values: Iterable<string>): RegExp {
  const bodies: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const normalized = value.trim();
    if (!normalized) {
      continue;
    }
    const key = normalized.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    bodies.push(createCaseInsensitiveBody(normalized));
  }
  // Create single RegExp with alternation - no anchors or capturing groups
  return new RegExp(bodies.join("|"));
}

function createCaseInsensitiveBody(value: string): string {
  let pattern = "";
  for (const char of value) {
    pattern += createCaseInsensitiveFragment(char);
  }
  return pattern;
}

function createCaseInsensitiveFragment(char: string): string {
  const lower = char.toLowerCase();
  const upper = char.toUpperCase();
  if (lower === upper) {
    return escapeRegExpChar(char);
  }
  return `[${escapeRegExpChar(lower)}${escapeRegExpChar(upper)}]`;
}

function escapeRegExpChar(char: string): string {
  return char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const HTTP_METHOD_VARIANTS = caseInsensitivePattern([
  "GET",
  "POST",
  "PATCH",
  "DELETE",
  "PUT",
]);
const REGION_VARIANTS = caseInsensitivePattern(Object.keys(REGION_EXPECTATIONS));
const SELECTION_VARIANTS = caseInsensitivePattern(
  (Object.values(REGION_EXPECTATIONS) as Array<{ expected: string }>).map(
    (detail) => detail.expected
  )
);
const BOOLEAN_VARIANTS = caseInsensitivePattern(["true", "false"]);

/** `{httpMethod}`: GET, POST, PATCH, DELETE or PUT, in any case. */
export const httpMethod = defineParameterType({
  name: "httpMethod",
  regexp: HTTP_METHOD_VARIANTS,
  transformer: (method: string): HttpMethod => String(method).toUpperCase() as HttpMethod,
});

/** `{menuRegion}`: a region of the seasonal menu, in any case. */
export const menuRegion = defineParameterType({
  name: "menuRegion",
  regexp: REGION_VARIANTS,
  transformer: (value: string): MenuRegion => {
    const region = normalizeRegion(String(value));
    if (!region) {
      throw new Error(`Unknown Brew Buddy region: ${String(value)}`);
    }
    return region;
  },
});

/**
 * `{menuSelection}`: a regional beverage. The builder's version of this type also compared the beverage with the
 * region the scenario had chosen, from inside the transformer; a suite-tree transformer is not handed the scenario's
 * state, so that check is `assertRegionFits` in `steps/brew-buddy/menu.steps.ts`, which the step that takes this type
 * calls.
 */
export const menuSelection = defineParameterType({
  name: "menuSelection",
  regexp: SELECTION_VARIANTS,
  transformer: (value: string): MenuExpectation => {
    const expectation = resolveExpectationByBeverage(String(value));
    if (!expectation) {
      throw new Error(`No menu expectation registered for beverage ${String(value)}`);
    }
    return expectation;
  },
});

/** `{menuSeasonal}`: true or false, in any case. */
export const menuSeasonal = defineParameterType({
  name: "menuSeasonal",
  regexp: BOOLEAN_VARIANTS,
  transformer: (value: string): boolean => /^true$/i.test(String(value)),
});

export const brewBuddyParameterTypes = [httpMethod, menuRegion, menuSelection, menuSeasonal] as const;
