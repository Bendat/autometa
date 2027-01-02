import type { HTTPResponse } from "../http-response";
import type { StatusCode } from "../types";

/**
 * The bodies a project's operations answer with, by `operationId` and then by status. It is empty here: a spec is read at
 * run time, so a project declares what it wants typed, with the types `autometa generate openapi` writes for it.
 * `ensure.http.last({ operationId })` and `lastHttpResponse({ operationId })` then answer a reply typed by status.
 *
 * @example
 * ```ts
 * import type { GetOrderResponse200, GetOrderResponse404 } from "#openapi/cafe";
 *
 * declare module "@autometa/http" {
 *   interface HttpOperationReplies {
 *     getOrder: { 200: GetOrderResponse200; 404: GetOrderResponse404 };
 *   }
 * }
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface HttpOperationReplies {}

/** One member per status the operation declares, and `unknown` for every other status. */
type OperationReply<Bodies> =
  | { [S in keyof Bodies & StatusCode]: HTTPResponse<Bodies[S], S> }[keyof Bodies & StatusCode]
  | HTTPResponse<unknown, Exclude<StatusCode, keyof Bodies>>;

/** The reply to a filter: typed when it names an operation in {@link HttpOperationReplies}. */
export type HttpReplyOf<F> = F extends { readonly operationId: infer Id extends keyof HttpOperationReplies }
  ? OperationReply<HttpOperationReplies[Id]>
  : HTTPResponse<unknown>;
