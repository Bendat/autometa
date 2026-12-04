/**
 * The Standard Schema v1 contract (https://standardschema.dev), written out so Autometa takes
 * schemas from zod, valibot, ArkType and others without depending on any of them.
 *
 * A schema is any object with a `~standard` property. Autometa reads the output type with
 * {@link InferSchemaOutput} and validates with `~standard.validate`.
 */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly "~standard": StandardSchemaV1Props<Input, Output>;
}

export interface StandardSchemaV1Props<Input = unknown, Output = Input> {
  readonly version: 1;
  readonly vendor: string;
  readonly validate: (
    value: unknown
  ) => StandardSchemaV1Result<Output> | Promise<StandardSchemaV1Result<Output>>;
  readonly types?: { readonly input: Input; readonly output: Output } | undefined;
}

export type StandardSchemaV1Result<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardSchemaV1Issue> };

export interface StandardSchemaV1Issue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

/** The type a schema produces: `InferSchemaOutput<typeof Order>`. */
export type InferSchemaOutput<S extends StandardSchemaV1> = NonNullable<
  S["~standard"]["types"]
>["output"];

/** True for an object that carries a Standard Schema v1 `~standard` property. */
export function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  if (typeof value !== "object" && typeof value !== "function") {
    return false;
  }
  if (value === null) {
    return false;
  }
  const props = (value as { readonly "~standard"?: unknown })["~standard"];
  return (
    typeof props === "object" &&
    props !== null &&
    typeof (props as { readonly validate?: unknown }).validate === "function"
  );
}

export type SchemaOutcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly issues: ReadonlyArray<StandardSchemaV1Issue> }
  | { readonly ok: "async" };

/**
 * Validates `value` synchronously. A schema whose `validate` returns a promise gives
 * `{ ok: "async" }`: tables and doc strings are checked before the handler runs, so they take
 * synchronous schemas only.
 */
export function validateSchemaSync(schema: StandardSchemaV1, value: unknown): SchemaOutcome {
  const result = schema["~standard"].validate(value);
  if (result instanceof Promise) {
    // Settle the promise so a rejection is not reported as unhandled.
    result.then(
      () => undefined,
      () => undefined
    );
    return { ok: "async" };
  }
  if (result.issues !== undefined) {
    return { ok: false, issues: result.issues };
  }
  return { ok: true, value: result.value };
}

/** One line per issue: `path: message`, or just the message when the issue has no path. */
export function describeIssues(issues: ReadonlyArray<StandardSchemaV1Issue>): string {
  return issues
    .map((issue) => {
      const path = (issue.path ?? [])
        .map((segment) =>
          String(typeof segment === "object" && segment !== null ? segment.key : segment)
        )
        .join(".");
      return path === "" ? issue.message : `${path}: ${issue.message}`;
    })
    .join("; ");
}
