import { invalidEnv, ParseFailure } from "./errors";
import type { DeepReadonly, EnvVar, Refined, StandardSchemaLike } from "./types";

/** Where a variable keeps its state: a registered symbol, so another copy of this package reads the same field. */
export const VAR = Symbol.for("@autometa/env/var");

/** Everything a variable is, at run time. The type parameters of {@link EnvVar} are erased: this is all the resolver has. */
export interface VarState {
  /** The builder's name (`url`, `int`, ...), for messages. */
  readonly type: string;
  /** Raw text in, parsed value out. Throws {@link ParseFailure} with what was wrong. */
  readonly parse: (raw: string) => unknown;
  readonly optional: boolean;
  readonly secret: boolean;
  readonly hasDefault: boolean;
  /** A string default is text that parses like a value from a file; any other value is used as it is. */
  readonly defaultValue: unknown;
  /** The guards of `.narrow(...)`, all of which the parsed value must pass. */
  readonly guards: readonly ((value: any) => boolean)[];
  /** On a refinement a parent handle gave: the key it refines. A variable made by a builder has none. */
  readonly origin: string | undefined;
}

const methods = {
  optional(this: object) {
    return make({ ...stateOf(this), optional: true });
  },
  default(this: object, value: unknown) {
    return make({ ...stateOf(this), optional: false, hasDefault: true, defaultValue: value });
  },
  required(this: object) {
    return make({ ...stateOf(this), optional: false, hasDefault: false, defaultValue: undefined });
  },
  secret(this: object) {
    return make({ ...stateOf(this), secret: true });
  },
  narrow(this: object, check: (value: unknown) => boolean) {
    if (typeof check !== "function") {
      throw invalidEnv("narrow(...) needs a guard function: narrow((value): value is 'a' | 'b' => ...).");
    }
    const state = stateOf(this);
    return make({ ...state, guards: [...state.guards, check] });
  },
};

const make = (state: VarState): any => {
  const value = Object.create(methods) as Record<PropertyKey, unknown>;
  Object.defineProperty(value, VAR, { value: Object.freeze(state), enumerable: false });
  Object.defineProperty(value, "meta", {
    value: Object.freeze({ optional: state.optional, secret: state.secret, hasDefault: state.hasDefault }),
    enumerable: true,
  });
  return Object.freeze(value);
};

/** The state of a variable or refinement, or `undefined` for anything else. */
export const readVar = (value: unknown): VarState | undefined =>
  typeof value === "object" && value !== null ? (value as { [VAR]?: VarState })[VAR] : undefined;

const stateOf = (value: object): VarState => readVar(value) as VarState;

/** The refinement of an inherited variable that a parent handle gives for `key`. */
export const refinementOf = (variable: unknown, key: string): Refined<unknown, boolean, boolean> =>
  make({ ...(readVar(variable) as VarState), origin: key });

const variable = <Out>(type: string, parse: (raw: string) => unknown): EnvVar<Out> =>
  make({ type, parse, optional: false, secret: false, hasDefault: false, defaultValue: undefined, guards: [], origin: undefined });

const fail = (expected: string): never => {
  throw new ParseFailure(`expected ${expected}`);
};

const asInt = (raw: string): number => {
  const text = raw.trim();
  // A string scan: the digits are checked one by one, no pattern runs over the text.
  const digits = text.startsWith("-") || text.startsWith("+") ? text.slice(1) : text;
  if (digits === "" || [...digits].some((char) => char < "0" || char > "9")) {
    return fail("a whole number");
  }
  const number = Number(text);
  return Number.isSafeInteger(number) ? number : fail("a whole number within the safe range");
};

const BOOLEANS = new Map<string, boolean>([
  ["true", true], ["1", true], ["yes", true], ["on", true],
  ["false", false], ["0", false], ["no", false], ["off", false],
]);

const DURATION_UNITS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** `30s`, `500ms`, `2m`, `1.5h`, `1d`, or a bare number of milliseconds. */
const asDuration = (raw: string): number => {
  const text = raw.trim().toLowerCase();
  let cut = text.length;
  while (cut > 0 && ((text[cut - 1] as string) < "0" || (text[cut - 1] as string) > "9") && text[cut - 1] !== ".") {
    cut--;
  }
  const amount = Number(text.slice(0, cut));
  const unit = text.slice(cut) || "ms";
  const scale = DURATION_UNITS[unit];
  return text.slice(0, cut) === "" || !Number.isFinite(amount) || scale === undefined
    ? fail("a duration such as 500ms, 30s, 2m, 1h or 1d")
    : Math.round(amount * scale);
};

const isStandard = (value: unknown): value is StandardSchemaLike =>
  typeof value === "object" && value !== null && typeof (value as StandardSchemaLike)["~standard"]?.validate === "function";

/** Runs a Standard Schema on a value: its output, or a failure that lists its issues. */
const through = (schema: StandardSchemaLike, value: unknown): unknown => {
  const outcome = schema["~standard"].validate(value);
  if (outcome instanceof Promise) {
    outcome.catch(() => undefined);
    return fail("a value a synchronous schema can check: this schema validates asynchronously");
  }
  const result = outcome as { value?: unknown; issues?: ReadonlyArray<{ message: string; path?: ReadonlyArray<PropertyKey | { key: PropertyKey }> }> };
  if (result.issues !== undefined) {
    // The issue text is the validator's own and often quotes the input (valibot, zod), so a secret key gets a message
    // that only says where the schema objected.
    const places = result.issues
      .map((issue) => (issue.path ?? []).map((part) => String(typeof part === "object" ? part.key : part)).join("."))
      .filter((place) => place !== "");
    throw new ParseFailure(
      result.issues.map((issue) => issue.message).join("; "),
      `expected a value the schema accepts${places.length > 0 ? ` (it objected at ${[...new Set(places)].join(", ")})` : ""}`
    );
  }
  return result.value;
};

const needSchema = (builder: string, schema: unknown): StandardSchemaLike => {
  if (!isStandard(schema)) {
    throw invalidEnv(`e.${builder}(...) needs a Standard Schema (an object with a "~standard" property, as zod, valibot and ArkType make).`);
  }
  return schema;
};

/**
 * The builders of an env schema. Each makes a variable that is required until you say otherwise:
 * `e.url().default("http://localhost:3005")`, `e.string().secret().optional()`.
 *
 * An empty value counts as not set, whatever the builder: a blank `KEY=` in a file asks for the default, or reports
 * the key as missing.
 */
export const e = {
  /** Any text. */
  string: (): EnvVar<string> => variable("string", (raw) => raw),
  /** A URL with a scheme and `//`: `http://localhost:3005`. `localhost:3005` is not one. */
  url: (): EnvVar<string> =>
    variable("url", (raw) => {
      const text = raw.trim();
      try {
        new URL(text);
      } catch {
        return fail("a URL such as http://localhost:3005");
      }
      return text.includes("://") ? text : fail("a URL such as http://localhost:3005");
    }),
  /** A whole number. */
  int: (): EnvVar<number> => variable("int", asInt),
  /** Any finite number. */
  number: (): EnvVar<number> =>
    variable("number", (raw) => {
      const number = Number(raw);
      return raw.trim() === "" || !Number.isFinite(number) ? fail("a number") : number;
    }),
  /** A port, 1 to 65535. */
  port: (): EnvVar<number> =>
    variable("port", (raw) => {
      const port = asInt(raw);
      return port >= 1 && port <= 65_535 ? port : fail("a port between 1 and 65535");
    }),
  /** `true`, `false`, `1`, `0`, `yes`, `no`, `on` or `off`, in any case. */
  bool: (): EnvVar<boolean> =>
    variable("bool", (raw) => BOOLEANS.get(raw.trim().toLowerCase()) ?? fail("true, false, 1, 0, yes or no")),
  /** One of a fixed list. */
  enum: <const T extends string>(values: readonly T[]): EnvVar<T> => {
    if (!Array.isArray(values) || values.length === 0 || values.some((value) => typeof value !== "string")) {
      throw invalidEnv("e.enum(values) needs a non-empty list of strings.");
    }
    return variable("enum", (raw) => (values as readonly string[]).includes(raw.trim()) ? raw.trim() : fail(`one of ${values.map((value) => `"${value}"`).join(", ")}`));
  },
  /** A length of time, as milliseconds: `30s`, `500ms`, `2m`, `1h`, `1d`. */
  duration: (): EnvVar<number> => variable("duration", asDuration),
  /** A list: `a,b,c` with the separator you choose, each item parsed by `item`. */
  list: <O>(item: EnvVar<O, boolean, boolean>, options: { readonly sep?: string } = {}): EnvVar<readonly DeepReadonly<O>[]> => {
    const itemState = readVar(item);
    if (itemState === undefined) {
      throw invalidEnv("e.list(item) needs a variable from e: e.list(e.int()).");
    }
    const { parse: parseItem, guards } = itemState;
    const separator = options.sep ?? ",";
    return variable("list", (raw) =>
      raw
        .split(separator)
        .map((part) => part.trim())
        .filter((part) => part !== "")
        .map((part, index) => {
          const value = parseItem(part);
          // The item's `.narrow(...)` guards are part of what it accepts. The message names the place, never the text.
          if (guards.some((guard) => !guard(value))) {
            throw new ParseFailure(`expected every item to satisfy its narrowing check, but the item at index ${index} does not`);
          }
          return value;
        })
    );
  },
  /** JSON text. With a Standard Schema, the parsed value is checked and typed by it. */
  json: <O = unknown>(schema?: StandardSchemaLike<O>): EnvVar<DeepReadonly<O>> => {
    const checked = schema === undefined ? undefined : needSchema("json", schema);
    return variable("json", (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return fail("JSON text");
      }
      return checked === undefined ? parsed : through(checked, parsed);
    });
  },
  /** Any Standard Schema: it receives the raw text, so use a coercing one (`z.coerce.number()`). */
  from: <O>(schema: StandardSchemaLike<O>): EnvVar<DeepReadonly<O>> => {
    const checked = needSchema("from", schema);
    return variable("from", (raw) => through(checked, raw));
  },
};
