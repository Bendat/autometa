import { is } from "@autometa/assertions";
import { describeBody } from "../envelopes/errors";
import { attributesOf, isPlainObject } from "../envelopes/payload";
import { defineEnvelope, type Envelope, type Message } from "../envelopes/types";
import type { HTTPResponse } from "../http-response";
import { httpStepsError } from "./errors";
import { getPathValue } from "./fields";
import { compileExpectedTemplate, type MarkerRuntimeContext } from "./markers";
import { finishRequestValue, type TemplateRuntimeContext } from "./templates";

/*
 * What the steps of both tiers do with "the message" (D-169, D-170): a message is what an envelope writes a request from,
 * and what it reads back out of a response.
 */

/** The line a refusal shows to add an envelope. */
export const EXAMPLE_ENVELOPE = 'pubsubPush({ subscription: "projects/my-project/subscriptions/my-subscription" })';

/** AM4501 for an `envelope` that is not a name, a `wrap` and an `unwrap`. */
export function refuseBadEnvelope(value: unknown, site: { readonly label: string; readonly location?: string }): void {
  try {
    defineEnvelope(value as Envelope);
  } catch {
    throw httpStepsError(
      "AM4501",
      `${site.label}: "envelope" must be an envelope, with a name, a wrap and an unwrap: ${EXAMPLE_ENVELOPE}, or one of your own made with defineEnvelope.`,
      site.location !== undefined ? { location: site.location } : undefined
    );
  }
}

/**
 * The attributes a message is sent with, from what a table or a mapping gives: every value as text, and a value that is
 * not there (`#notpresent`, `#null`, `undefined`) left out.
 */
export function messageAttributes(given: unknown, stepLabel: string, location?: string): Record<string, string> | undefined {
  const values = finishRequestValue(given);
  if (values === undefined || values === null) return undefined;
  if (!isPlainObject(values)) {
    throw httpStepsError(
      "AM4505",
      `'${stepLabel}': message attributes are an object of names and values, and this is ${describeBody(values)}.`,
      location !== undefined ? { location } : undefined
    );
  }
  return attributesOf(Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null)));
}

export type MessageRead = { readonly ok: true; readonly message: Message } | { readonly ok: false; readonly detail: string };

/**
 * The message a response carries: the whole response (its body and headers, as a binary CloudEvent needs), or the value at
 * `at` in its body. A value that is not there, or not the envelope's shape (AM4509), is what the check fails with.
 */
export function readMessage(envelope: Envelope, response: HTTPResponse<unknown>, at: string | undefined): MessageRead {
  let delivery = { body: response.data, headers: response.headers };
  if (at !== undefined) {
    const found = getPathValue(response.data, at);
    if (!found.found || found.value === undefined) {
      return { ok: false, detail: `there is no message at "${at}": the response body is ${describeBody(response.data)}.` };
    }
    delivery = { body: found.value, headers: {} };
  }
  try {
    return { ok: true, message: envelope.unwrap(delivery) };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

/** A message's payload as a check's comparisons read a response: a body with no headers to say what it is. */
export const payloadAsResponse = (message: Message): HTTPResponse<unknown> =>
  ({ data: message.payload, headers: {} }) as unknown as HTTPResponse<unknown>;

/**
 * What a message's attributes are expected to hold. Names are the attributes' own, and values are read with the markers and
 * placeholders of any check; an attribute is text, so a number or boolean a placeholder makes is compared as text.
 */
export function compileExpectedAttributes(
  rows: readonly (readonly [string, string])[],
  templateCtx: TemplateRuntimeContext,
  markerCtx: MarkerRuntimeContext
): unknown {
  const expected: Record<string, unknown> = {};
  for (const [name, value] of rows) {
    const compiled = compileExpectedTemplate(value, "contains", templateCtx, markerCtx);
    expected[name] = typeof compiled === "number" || typeof compiled === "boolean" ? String(compiled) : compiled;
  }
  return is.objectContaining(expected);
}
