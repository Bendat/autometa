import type { HTTPRequest } from "./http-request";
import type { RedirectHop } from "./redirects";
import type { HTTPAdditionalOptions, StatusCode } from "./types";

/** What a transport returns for a request. */
export interface HTTPTransportResponse<T = unknown> {
  /** The status code. */
  status: StatusCode;
  /** The status text. */
  statusText: string;
  /** Response headers; a list is joined with commas by the client. */
  headers: Record<string, string | string[]>;
  /** The body: bytes for the client to read by content type, or a value already parsed. */
  data: T;
  /**
   * The redirects the transport followed before this response, in order. A transport that follows redirects itself lists
   * them here (the fetch transport does); one that cannot leaves it out, and the response has no hops.
   */
  redirects?: readonly RedirectHop[];
}

/** What sends a request. Replace it with `withTransport` or `HTTP.create({ transport })`. */
export interface HTTPTransport<TOptions = Record<string, unknown>> {
  /**
   * Sends the request with the options and resolves with the response, whatever its status; rejects when none arrives.
   */
  send<TRequest, TResponse>(
    request: HTTPRequest<TRequest>,
    options: HTTPAdditionalOptions<TOptions>
  ): Promise<HTTPTransportResponse<TResponse>>;
}
