import type { Rule } from "../types";
import { hookNames } from "./hook-names";
import { parameterTypeKeys } from "./parameter-type-keys";

/**
 * Every rule, in the order the runner applies them. The order is fixed so a
 * full run is deterministic. Add new rules at the end unless one depends on
 * another having run first.
 */
export const rules: readonly Rule[] = [hookNames, parameterTypeKeys];

export function findRule(name: string): Rule | undefined {
  return rules.find((rule) => rule.name === name);
}

export { hookNames, parameterTypeKeys };
