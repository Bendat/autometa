/**
 * A requirement a node can ask of the environment (D-31): a key, `{ allOf: [...] }` or `{ anyOf: [...] }`, nested as
 * deep as you like. A node's `requires` array is `allOf` its keys; a name in `requires` is looked up in the config's
 * `env.requirements`.
 */
export type Requirement = string | { readonly allOf: readonly Requirement[] } | { readonly anyOf: readonly Requirement[] };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** True when a value is shaped like a {@link Requirement}. */
export const isRequirement = (value: unknown): value is Requirement => {
  if (typeof value === "string") {
    return value !== "";
  }
  if (!isRecord(value)) {
    return false;
  }
  const list = value["allOf"] ?? value["anyOf"];
  return Object.keys(value).length === 1 && Array.isArray(list) && list.length > 0 && list.every(isRequirement);
};

/** The keys a requirement mentions, in the order written. */
export const requirementKeys = (requirement: Requirement): string[] =>
  typeof requirement === "string"
    ? [requirement]
    : ("allOf" in requirement ? requirement.allOf : requirement.anyOf).flatMap(requirementKeys);

const present = (requirement: Requirement, has: (key: string) => boolean): boolean =>
  typeof requirement === "string"
    ? has(requirement)
    : "allOf" in requirement
      ? requirement.allOf.every((item) => present(item, has))
      : requirement.anyOf.some((item) => present(item, has));

/** `IMPORT_TOKEN or (IMPORT_DEV_ISSUER and IMPORT_DEV_SUBJECT)`: the requirement as a sentence. */
export const describeRequirement = (requirement: Requirement, nested = false): string => {
  if (typeof requirement === "string") {
    return requirement;
  }
  const all = "allOf" in requirement;
  const text = (all ? requirement.allOf : requirement.anyOf).map((item) => describeRequirement(item, true)).join(all ? " and " : " or ");
  return nested && (all ? requirement.allOf : requirement.anyOf).length > 1 ? `(${text})` : text;
};

/** Whether a requirement holds, given which keys have a value. */
export const evaluateRequirement = (
  requirement: Requirement,
  has: (key: string) => boolean
): { readonly met: boolean; readonly description: string } => ({ met: present(requirement, has), description: describeRequirement(requirement) });
