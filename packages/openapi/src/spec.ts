import { createHash } from "node:crypto";

import { AM4414, SpecError, type SpecDiagnostic } from "./errors";
import { createMatcher, type SpecMatch } from "./match";
import { canonicalJson, type OpenApiDocument } from "./json";
import {
  buildModel,
  type SpecComponentSchema,
  type SpecInfo,
  type SpecModel,
  type SpecOperation,
  type SpecServer,
} from "./model";

/**
 * A loaded spec: the normalised 3.1 document, the operations and schemas read from it, and a way
 * to look an operation up by its `operationId`. `loadSpec` returns one at run time, and the
 * generated `spec.ts` builds one with `createSpec`, so both are the same object.
 */
export interface SpecHandle<Ids extends Readonly<Record<string, string>> = Readonly<Record<string, string>>> {
  /** The name the spec goes by: its key in the config, or its file name. */
  readonly name: string;
  /** Where it was read from, as the caller gave it (relative to the folder it was loaded from). */
  readonly source: string;
  /** `sha256:` and the hex digest of the bundled document, so a report names the exact spec. */
  readonly hash: string;
  /** The `openapi` value the file declared, for example `3.0.3`. */
  readonly declaredVersion: string;
  /** The normalised document: OpenAPI 3.1, every `$ref` inside it. */
  readonly document: OpenApiDocument;
  readonly info: SpecInfo;
  readonly servers: readonly SpecServer[];
  readonly operations: readonly SpecOperation[];
  /** The schemas under `components.schemas`, in the order the spec lists them. */
  readonly schemas: readonly SpecComponentSchema[];
  /** Every `operationId`, as a constant to autocomplete: `spec.ids.createOrder`. */
  readonly ids: Ids;
  /** Warnings found while loading (derived ids, or errors the config chose to tolerate). */
  readonly diagnostics: readonly SpecDiagnostic[];
  /** The operation with this id. An unknown id throws with the nearest ids (AM4414). */
  operation(id: string): SpecOperation;
  /**
   * The operation a call belongs to, from its method and its path relative to the client's base
   * URL (`"GET", "/v1/orders/42"`): concrete paths first, then the template with the fewest
   * parameter segments, then the longest literal prefix. `undefined` when the spec documents no
   * such operation. This is what `HTTP.create({ spec })` calls, so a handle can be given to a
   * client as it is.
   */
  match(method: string, path: string): SpecMatch | undefined;
}

export interface CreateSpecInput<Ids extends Readonly<Record<string, string>>> {
  readonly name: string;
  readonly source: string;
  /**
   * The spec's hash. Leave it out and `createSpec` computes it from `document` with
   * {@link computeSpecHash}, which is the hash `loadSpec` gives the same file and the one
   * `autometa coverage openapi` matches recorded calls on. Give it only when `document` is not the
   * document that was hashed (generated code embeds the normalised document and passes the hash of
   * the bundled one).
   */
  readonly hash?: string | undefined;
  readonly declaredVersion: string;
  readonly document: OpenApiDocument;
  readonly ids?: Ids;
  readonly diagnostics?: readonly SpecDiagnostic[];
}

/**
 * The hash of a spec document: `sha256:` and the hex SHA-256 of the document printed as JSON with
 * its keys sorted at every depth, so the same document hashes the same however its keys are
 * ordered and whether it was read from YAML or JSON.
 *
 * `loadSpec` hashes the bundled document (the file with every file it references pulled in), and
 * the recorded calls that `autometa coverage openapi` counts name a spec by this hash. A project
 * that builds its spec with {@link createSpec} from the same document gets the same value, with no
 * code of its own: `createSpec` calls this when it is not given a `hash`.
 */
export const computeSpecHash = (document: OpenApiDocument): string =>
  `sha256:${createHash("sha256").update(canonicalJson(document)).digest("hex")}`;

/** Edit distance, for "did you mean". Small inputs only. */
const distance = (a: string, b: string): number => {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      row[j] = Math.min(
        (previous[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (previous[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    previous = row;
  }
  return previous[b.length] as number;
};

export const nearest = (wanted: string, candidates: readonly string[], limit = 3): string[] =>
  candidates
    .map((candidate) => ({ candidate, score: distance(wanted.toLowerCase(), candidate.toLowerCase()) }))
    .filter((entry) => entry.score <= Math.max(2, Math.floor(wanted.length / 3)))
    .sort((a, b) => a.score - b.score || a.candidate.localeCompare(b.candidate))
    .slice(0, limit)
    .map((entry) => entry.candidate);

/**
 * Builds a spec handle from an already normalised document. The generated `spec.ts` calls this
 * with the document it embeds; `loadSpec` calls it after bundling, validating and upgrading.
 * A project can call it with an OpenAPI 3.1 document it holds (read from a file, say): without a
 * `hash` the handle's hash is {@link computeSpecHash} of that document.
 */
export const createSpec = <Ids extends Readonly<Record<string, string>> = Readonly<Record<string, string>>>(
  input: CreateSpecInput<Ids>
): SpecHandle<Ids> => {
  return finishSpec(input, buildModel(input.document).model);
};

/** The shared tail of `createSpec` and `loadSpec`: the model's operations may carry file locations. */
export const finishSpec = <Ids extends Readonly<Record<string, string>>>(
  input: CreateSpecInput<Ids>,
  model: SpecModel
): SpecHandle<Ids> => {
  const operations = model.operations;
  const byId = new Map(operations.map((operation) => [operation.id, operation]));
  const match = createMatcher(operations, model.servers);
  const ids = (input.ids ?? Object.fromEntries(operations.map((operation) => [operation.id, operation.id]))) as Ids;
  return {
    name: input.name,
    source: input.source,
    hash: input.hash ?? computeSpecHash(input.document),
    declaredVersion: input.declaredVersion,
    document: input.document,
    info: model.info,
    servers: model.servers,
    operations,
    schemas: model.schemas,
    ids,
    diagnostics: input.diagnostics ?? [],
    match,
    operation(id: string): SpecOperation {
      const found = byId.get(id);
      if (found) return found;
      const close = nearest(id, [...byId.keys()]);
      throw new SpecError([
        {
          code: AM4414,
          severity: "error",
          message:
            `No operation "${id}" in ${input.name}.` +
            (close.length > 0 ? ` Did you mean ${close.join(" or ")}?` : ` Known operations: ${[...byId.keys()].join(", ")}.`),
        },
      ]);
    },
  };
};
