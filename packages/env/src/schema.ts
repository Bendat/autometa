import { EnvError, invalidEnv, ParseFailure } from "./errors";
import type { EnvShape, EnvSchema } from "./types";
import { readVar, refinementOf, type VarState } from "./vars";

const SCHEMA = Symbol.for("@autometa/env/schema");

/** A default that is text must parse as its variable, and every default must satisfy the narrowing guards: found where it is written, not in a scenario. */
const checkDefault = (key: string, state: VarState): void => {
  if (!state.hasDefault) {
    return;
  }
  const shown = state.secret ? "the default" : `the default ${JSON.stringify(state.defaultValue)}`;
  let value = state.defaultValue;
  if (typeof value === "string") {
    try {
      value = state.parse(value);
    } catch (error) {
      if (error instanceof ParseFailure) {
        throw invalidEnv(`env key ${key}: ${shown} does not parse: ${state.secret ? (error.safeMessage ?? error.message) : error.message}.`);
      }
      throw error;
    }
  }
  if (state.guards.some((guard) => !guard(value))) {
    throw invalidEnv(`env key ${key}: ${shown} does not satisfy the narrowing check.`);
  }
};

/** What a schema value keeps beside its shape. */
interface SchemaState {
  /** The schema it was extended from: a child node's schema must be an extension of its parent's. */
  readonly parent: SchemaValue | undefined;
  /** The keys this schema adds or refines (an inherited key it does not touch is not here). */
  readonly own: readonly string[];
}

/** The run-time shape of a schema value: a record of variables (`readVar` reads each), and `extend`. */
export interface SchemaValue {
  readonly shape: Readonly<Record<string, object>>;
  extend(def: (parent: Record<string, unknown>) => Record<string, unknown>): SchemaValue;
}

const create = (shape: Record<string, object>, state: SchemaState): SchemaValue => {
  const schema = {
    shape: Object.freeze(shape),
    extend(def: (parent: Record<string, unknown>) => Record<string, unknown>): SchemaValue {
      if (typeof def !== "function") {
        throw invalidEnv("extend(...) needs a function: rootEnv.extend((parent) => ({ KEY: e.string() })).");
      }
      const handle = Object.freeze(Object.fromEntries(Object.entries(shape).map(([key, value]) => [key, refinementOf(value, key)])));
      const declared = def(handle);
      if (typeof declared !== "object" || declared === null || Array.isArray(declared)) {
        throw invalidEnv("An env function must return an object of variables: (parent) => ({ KEY: e.string() }).");
      }
      const added: Record<string, object> = {};
      for (const [key, value] of Object.entries(declared)) {
        const state = readVar(value);
        if (state === undefined) {
          throw invalidEnv(`env.${key} is not a variable: build it with e.string(), e.int(), e.url() ..., or refine an inherited key with parent.${key}.`);
        }
        const inherited = Object.prototype.hasOwnProperty.call(shape, key);
        if (inherited && state.origin !== key) {
          throw invalidEnv(
            `env key ${key} is inherited: refine it with parent.${key}.required(), .default(), .narrow() or .secret(). ` +
              (state.origin === undefined ? "A new variable cannot replace it." : `This value refines "${state.origin}", not "${key}".`)
          );
        }
        if (!inherited && state.origin !== undefined) {
          throw invalidEnv(`env key ${key} uses the refinement of the inherited key "${state.origin}". A refinement belongs to its own key: write ${key}: e.string() ... for a new key.`);
        }
        checkDefault(key, state);
        added[key] = value as object;
      }
      return create({ ...shape, ...added }, { parent: schema, own: Object.keys(added) });
    },
  } as SchemaValue;
  Object.defineProperty(schema, SCHEMA, { value: Object.freeze(state), enumerable: false });
  return Object.freeze(schema);
};

/**
 * The root's schema: a record of variables built with `e`. Children extend it with `extend((parent) => ...)`, or
 * declare `env: (parent) => ...` on the node.
 *
 * ```ts
 * export const rootEnv = defineEnv({
 *   CAFE_URL: e.url().default("https://cafe.example"),
 *   TILL_TOKEN: e.string().secret().optional(),
 * });
 * ```
 */
export function defineEnv<S extends EnvShape>(shape: S): EnvSchema<S>;
export function defineEnv(shape: unknown): unknown {
  if (typeof shape !== "object" || shape === null || Array.isArray(shape)) {
    throw invalidEnv("defineEnv(...) needs an object of variables: defineEnv({ KEY: e.string() }).");
  }
  for (const [key, value] of Object.entries(shape)) {
    const state = readVar(value);
    if (state === undefined) {
      throw invalidEnv(`defineEnv: ${key} is not a variable: build it with e.string(), e.int(), e.url() and the other builders of e.`);
    }
    if (state.origin !== undefined) {
      throw invalidEnv(`defineEnv: ${key} refines an inherited key, and a root schema inherits nothing. Use e.* to declare it.`);
    }
    checkDefault(key, state);
  }
  return create({ ...(shape as Record<string, object>) }, { parent: undefined, own: Object.keys(shape) });
}

const readSchema = (value: unknown): SchemaState | undefined =>
  typeof value === "object" && value !== null ? (value as { [SCHEMA]?: SchemaState })[SCHEMA] : undefined;

export const isEnvSchema = (value: unknown): value is SchemaValue => readSchema(value) !== undefined;

/** A schema with no keys: what the root inherits, and what a node with no env of its own and no parent starts from. */
export const EMPTY_ENV: SchemaValue = create({}, { parent: undefined, own: [] });

export interface DerivedEnv {
  /** Every key the node sees. */
  readonly schema: SchemaValue;
  /** The keys the node adds or changes. */
  readonly own: readonly string[];
}

/**
 * The env of a node from what it declared and its parent's schema. `declared` is nothing (the node inherits), a
 * function of the parent handle, or a schema value extended from the parent's.
 */
export const deriveEnv = (declared: unknown, parent: SchemaValue, where: string): DerivedEnv => {
  if (declared === undefined) {
    return { schema: parent, own: [] };
  }
  if (typeof declared === "function") {
    try {
      const schema = parent.extend(declared as never);
      return { schema, own: readSchema(schema)?.own ?? [] };
    } catch (error) {
      // Name the node: the function runs where the node is declared, and the stack alone does not say which.
      throw error instanceof EnvError ? new EnvError(error.code, `on "${where}": ${error.detail}`) : error;
    }
  }
  const state = readSchema(declared);
  if (state === undefined) {
    throw invalidEnv(`env on "${where}" must be a schema (defineEnv(...) or parentEnv.extend(...)), or a function of the parent's variables: env: (parent) => ({ KEY: e.string() }).`);
  }
  // A schema made for another node would drop or change inherited keys without saying so.
  const parentless = state.parent === undefined && Object.keys(parent.shape).length === 0;
  if (state.parent !== parent && !parentless) {
    throw invalidEnv(
      `env on "${where}" was not extended from its parent's schema. Build it from the parent's: parentEnv.extend((parent) => ({ ... })), or write env: (parent) => ({ ... }) on the node.`
    );
  }
  const changed = Object.entries((declared as SchemaValue).shape)
    .filter(([key, value]) => (parent.shape as Record<string, object>)[key] !== value)
    .map(([key]) => key);
  return { schema: declared as SchemaValue, own: changed };
};

/** What the model records of each key: names and flags, never values (T7). */
export interface EnvKeyMeta {
  /** Not optional and with no default: a value must be supplied. */
  readonly required: boolean;
  readonly secret: boolean;
  readonly hasDefault: boolean;
}

export const describeShape = (schema: SchemaValue): Readonly<Record<string, EnvKeyMeta>> =>
  Object.freeze(
    Object.fromEntries(
      Object.entries(schema.shape).map(([key, value]) => {
        const state = readVar(value);
        return [key, Object.freeze({ required: !state?.optional && !state?.hasDefault, secret: state?.secret ?? false, hasDefault: state?.hasDefault ?? false })];
      })
    )
  );
