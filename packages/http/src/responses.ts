import type { HTTPResponse } from "./http-response";
import type { IntRange, SchemaParser, StatusCode } from "./types";

/** `"2xx"`: every status from 200 to 299. A status-class schema in `.returns({ ... })`, and a class in `.expect(...)`. */
export type StatusClass = "1xx" | "2xx" | "3xx" | "4xx" | "5xx";

/** The statuses a class stands for: `StatusesOf<"4xx">` is 400 to 499. */
export type StatusesOf<C extends StatusClass> = {
  "1xx": IntRange<100, 200>;
  "2xx": IntRange<200, 300>;
  "3xx": IntRange<300, 400>;
  "4xx": IntRange<400, 500>;
  "5xx": IntRange<500, 600>;
}[C];

/**
 * What `.returns({ ... })` takes: a schema per status, and a schema per status class for every status of the class that
 * has none of its own. A status may be written as a number or as a string (`200` or `"200"`: they are the same key at run
 * time, and the same status in the types). A schema is a Standard Schema, or any of the parser shapes `.schema(...)` takes.
 */
export type ReturnsMap = { readonly [K in StatusCode | `${StatusCode}` | StatusClass]?: SchemaParser };

/**
 * What a schema gives back: the `value` a Standard Schema validates to, or what `parse(...)`, `validate(...)` or the
 * function itself returns.
 */
export type SchemaOutput<P> = P extends {
  readonly "~standard": { readonly validate: (...args: never[]) => infer R };
}
  ? Extract<Awaited<R>, { readonly value: unknown }>["value"]
  : P extends { readonly parse: (...args: never[]) => infer T }
    ? T
    : P extends { readonly validate: (...args: never[]) => infer T }
      ? T
      : P extends (...args: never[]) => infer T
        ? T
        : unknown;

/** A key as the status it names: `200` and `"200"` are 200; anything else is nothing. */
type StatusOfKey<K> = K extends number ? K : K extends `${infer N extends number}` ? N : never;

type SpecificKeys<M> = Extract<StatusOfKey<keyof M>, StatusCode>;
type ClassKeys<M> = Extract<keyof M, StatusClass>;

/** The schema written for status `K`, whether its key is `200` or `"200"`. */
type SchemaFor<M, K> = K extends keyof M ? M[K] : `${K & number}` extends keyof M ? M[`${K & number}`] : never;

/** A response union member, or nothing when its status set is empty. */
type Member<T, S extends number> = [S] extends [never] ? never : HTTPResponse<T, S>;

/**
 * The response a request resolves with, from what `.returns(...)` was given: one member per status that has a schema
 * (its body typed by that schema), one per status class for the statuses of the class that have none of their own (its
 * body may be empty, which a class schema accepts without validating), and `HTTPResponse<unknown>` for every other
 * status. Discriminated by `status`, so `if (res.status === 202)` narrows `res.data`.
 */
export type ResponsesOf<M> =
  | { [K in SpecificKeys<M>]: HTTPResponse<SchemaOutput<SchemaFor<M, K>>, K> }[SpecificKeys<M>]
  | { [C in ClassKeys<M>]: Member<SchemaOutput<M[C]> | undefined, Exclude<StatusesOf<C>, SpecificKeys<M>>> }[ClassKeys<M>]
  | Member<unknown, Exclude<StatusCode, SpecificKeys<M> | StatusesOf<ClassKeys<M>>>>;

/**
 * `T` as it is, but never a place TypeScript infers from. Without it, a call whose result is assigned to a plain `HTTP`
 * makes the compiler work backwards from that type through the 500 statuses to a `.returns({ ... })` map, which takes
 * minutes. (`NoInfer` does the same from TypeScript 5.4; this form works on older compilers too.)
 */
export type Fixed<T> = [T][T extends unknown ? 0 : never];
