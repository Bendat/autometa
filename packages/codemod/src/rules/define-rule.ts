import type { Rule } from "../types";

/** Identity helper that gives rule modules type checking and one shape. */
export function defineRule(rule: Rule): Rule {
  return rule;
}
