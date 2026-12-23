import { sharedState, type SharedState } from "@autometa/errors";

/**
 * Masking by value, of the secrets an env declares. The client does not import `@autometa/env`, an optional peer: the
 * entry points that need it (`@autometa/http/runner` and `@autometa/http/steps`) install its redactor here, as shared
 * state (D-114), so it applies to every copy of this package. Without one, only masking by name applies.
 */
export interface ValueRedactor {
  text(text: string): string;
  bytes(bytes: Uint8Array): Uint8Array;
}

// Annotated, so the declaration names the type from `@autometa/errors` rather than a path into its source.
export const valueRedactorState: SharedState<ValueRedactor> = sharedState<ValueRedactor>(
  "@autometa/http/value-redactor",
  1,
  "@autometa/http"
);

export const redact = (text: string): string => valueRedactorState.read()?.text(text) ?? text;

export const redactBytes = (bytes: Uint8Array): Uint8Array => valueRedactorState.read()?.bytes(bytes) ?? bytes;
