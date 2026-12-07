import type { z } from "zod";

import { ExecutorConfigSchema, PartialExecutorConfigSchema } from "./schema";
import type { ConfigDefinitionInput } from "./types";

/**
 * A key in the object passed to `defineConfig` that the config schema does not know. The schema
 * strips such keys without a word, so a misspelt option silently does nothing.
 */
export interface UnknownConfigKey {
  /** The key as written, for example `stepScopping`. */
  readonly key: string;
  /** Full path from the top of the `defineConfig` input, for example `default.modules.stepScopping`. */
  readonly path: string;
  /** Path of the object that holds the key, for example `default.modules`. */
  readonly parent: string;
  /** The keys that object does accept; the closest one is the likely intended name. */
  readonly known: readonly string[];
}

// The schema is walked through zod's `_def`, which carries `typeName` for every type. Only the
// wrapper and container types this config schema uses are handled; anything else is a leaf.
interface ZodDef {
  readonly typeName?: string;
  readonly schema?: z.ZodTypeAny;
  readonly innerType?: z.ZodTypeAny;
  readonly type?: z.ZodTypeAny;
  readonly valueType?: z.ZodTypeAny;
  readonly options?: readonly z.ZodTypeAny[];
  readonly getter?: () => z.ZodTypeAny;
  readonly catchall?: z.ZodTypeAny;
  readonly shape?: () => Record<string, z.ZodTypeAny>;
}

const defOf = (schema: z.ZodTypeAny): ZodDef => (schema as unknown as { _def: ZodDef })._def;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

const walk = (
  schema: z.ZodTypeAny,
  value: unknown,
  path: string,
  found: UnknownConfigKey[]
): void => {
  if (value === undefined || value === null) {
    return;
  }
  const def = defOf(schema);

  switch (def.typeName) {
    case "ZodEffects":
      if (def.schema) walk(def.schema, value, path, found);
      return;
    case "ZodOptional":
    case "ZodNullable":
    case "ZodDefault":
      if (def.innerType) walk(def.innerType, value, path, found);
      return;
    case "ZodLazy":
      if (def.getter) walk(def.getter(), value, path, found);
      return;
    case "ZodArray":
      if (def.type && Array.isArray(value)) {
        value.forEach((item, index) => walk(def.type as z.ZodTypeAny, item, `${path}[${index}]`, found));
      }
      return;
    case "ZodRecord":
      if (def.valueType && isPlainObject(value)) {
        for (const [key, item] of Object.entries(value)) {
          walk(def.valueType, item, `${path}.${key}`, found);
        }
      }
      return;
    case "ZodUnion":
      // Only look inside an object option when the value is itself an object. A union may hold several object
      // forms (an env requirement is `{ allOf }` or `{ anyOf }`): the form that fits is the one that leaves the
      // fewest keys unknown, so a key of the other form is not reported.
      if (isPlainObject(value)) {
        let best: UnknownConfigKey[] | undefined;
        for (const option of def.options ?? []) {
          if (defOf(option).typeName !== "ZodObject") continue;
          const attempt: UnknownConfigKey[] = [];
          walk(option, value, path, attempt);
          if (best === undefined || attempt.length < best.length) best = attempt;
        }
        if (best) found.push(...best);
      }
      return;
    case "ZodObject": {
      if (!isPlainObject(value) || !def.shape) {
        return;
      }
      const shape = def.shape();
      const known = Object.keys(shape);
      const catchall = def.catchall && defOf(def.catchall).typeName !== "ZodNever" ? def.catchall : undefined;
      for (const [key, item] of Object.entries(value)) {
        const child = path ? `${path}.${key}` : key;
        const keySchema = shape[key];
        if (keySchema) {
          walk(keySchema, item, child, found);
        } else if (catchall) {
          walk(catchall, item, child, found);
        } else {
          found.push({ key, path: child, parent: path, known });
        }
      }
      return;
    }
    default:
      return;
  }
};

/**
 * Finds the keys in a `defineConfig` input that the schema does not know, at any depth.
 * `default` is checked against the executor schema and every entry of `environments` against its
 * partial form. `environment` is a function and is not walked.
 */
export const findUnknownConfigKeys = (input: ConfigDefinitionInput): readonly UnknownConfigKey[] => {
  const found: UnknownConfigKey[] = [];
  const topLevel = ["default", "environments", "environment"];

  if (isPlainObject(input)) {
    for (const key of Object.keys(input)) {
      if (!topLevel.includes(key)) {
        found.push({ key, path: key, parent: "", known: topLevel });
      }
    }
  }

  walk(ExecutorConfigSchema, input.default, "default", found);
  for (const [name, override] of Object.entries(input.environments ?? {})) {
    walk(PartialExecutorConfigSchema, override, `environments.${name}`, found);
  }
  return found;
};
