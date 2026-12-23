/**
 * Test helpers for the owners of Autometa's reserved media types (`application/vnd.autometa.*`).
 *
 * Each owner defines its record and JSON Schema in its own package (D-55). This entry checks that
 * what the package writes validates against the schema it publishes, and reads records back out of
 * a Messages stream:
 *
 * ```ts
 * import { assertValidRecord, recordsOf } from "@autometa/messages/testing";
 *
 * assertValidRecord(HTTP_EXCHANGE_SCHEMA, record);
 * const exchanges = recordsOf(envelopes, HTTP_EXCHANGE_MEDIA_TYPE);
 * ```
 *
 * No compatibility promise: it may change in any release.
 *
 * It is for tests. The package's main entry never imports it, and it needs `ajv` (an optional peer
 * dependency of this package) to be installed, so published code does not pull either in.
 */
import Ajv2020 from "ajv/dist/2020.js";
import type { ValidateFunction } from "ajv/dist/2020.js";

/** A JSON Schema (draft 2020-12), such as the ones `@autometa/messages` and its siblings export. */
export type RecordSchemaLike = object;

// ajv ships CommonJS; under Node's ESM loader the constructor is on `default` twice over.
type AjvConstructor = new (options: { strict: boolean; allErrors: boolean }) => {
  compile(schema: object): ValidateFunction;
};
const Ajv = ((Ajv2020 as unknown as { default?: AjvConstructor }).default ?? Ajv2020) as unknown as AjvConstructor;

const compiled = new WeakMap<object, ValidateFunction>();

function validatorFor(schema: RecordSchemaLike): ValidateFunction {
  const existing = compiled.get(schema);
  if (existing) {
    return existing;
  }
  // Strict mode makes a typo in a schema (an unknown keyword, an unresolvable `$ref`) fail loudly
  // instead of validating everything.
  const validator = new Ajv({ strict: true, allErrors: true }).compile(schema);
  compiled.set(schema, validator);
  return validator;
}

/**
 * The problems `value` has against `schema`, one line each (`/status: must be integer`). An empty
 * list means the record is valid. Unknown properties are fine unless the schema forbids them.
 */
export function validateRecord(schema: RecordSchemaLike, value: unknown): string[] {
  const validate = validatorFor(schema);
  if (validate(value)) {
    return [];
  }
  return (validate.errors ?? []).map((error) => {
    const where = error.instancePath === "" ? "(record)" : error.instancePath;
    const extra =
      error.keyword === "additionalProperties" && typeof error.params.additionalProperty === "string"
        ? ` (${error.params.additionalProperty})`
        : "";
    const missing =
      error.keyword === "required" && typeof error.params.missingProperty === "string"
        ? ` (${error.params.missingProperty})`
        : "";
    return `${where}: ${error.message ?? "is invalid"}${extra}${missing}`;
  });
}

/** Throws an error listing every problem when `value` does not match `schema`. */
export function assertValidRecord(schema: RecordSchemaLike, value: unknown): void {
  const problems = validateRecord(schema, value);
  if (problems.length > 0) {
    const title = (schema as { title?: unknown }).title;
    throw new Error(
      `${typeof title === "string" ? title : "The record"} does not match its schema:\n  ${problems.join("\n  ")}\nRecord: ${JSON.stringify(value)}`
    );
  }
}

/** The part of a Cucumber Messages envelope this entry reads. */
export interface AttachmentEnvelopeLike {
  readonly attachment?: {
    readonly mediaType: string;
    readonly body: string;
    readonly contentEncoding?: string;
    readonly testStepId?: string;
    readonly testCaseStartedId?: string;
  };
}

/** An Autometa record found in a stream, with where it was attached. */
export interface FoundRecord<T = unknown> {
  readonly record: T;
  readonly testStepId: string | undefined;
  readonly testCaseStartedId: string | undefined;
}

/**
 * Every record of `mediaType` attached anywhere in the stream, parsed, in stream order. Throws if
 * a body is not JSON, because a record that cannot be read is a bug in its owner.
 */
export function recordsOf<T = unknown>(
  envelopes: readonly AttachmentEnvelopeLike[],
  mediaType: string
): FoundRecord<T>[] {
  const found: FoundRecord<T>[] = [];
  for (const { attachment } of envelopes) {
    if (!attachment || attachment.mediaType !== mediaType) {
      continue;
    }
    const text =
      attachment.contentEncoding === "BASE64"
        ? Buffer.from(attachment.body, "base64").toString("utf8")
        : attachment.body;
    found.push({
      record: JSON.parse(text) as T,
      testStepId: attachment.testStepId,
      testCaseStartedId: attachment.testCaseStartedId,
    });
  }
  return found;
}
