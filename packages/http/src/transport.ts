import type { HTTPRequest } from "./http-request";
import type { RedirectHop } from "./redirects";
import type { HTTPAdditionalOptions, StatusCode } from "./types";

export interface HTTPTransportResponse<T = unknown> {
  status: StatusCode;
  statusText: string;
  headers: Record<string, string | string[]>;
  data: T;
  /**
   * The redirects the transport followed before this response, in order. A transport that follows redirects itself lists
   * them here (the fetch transport does); one that cannot leaves it out, and the response has no hops.
   */
  redirects?: readonly RedirectHop[];
}

export interface HTTPTransport<TOptions = Record<string, unknown>> {
  send<TRequest, TResponse>(
    request: HTTPRequest<TRequest>,
    options: HTTPAdditionalOptions<TOptions>
  ): Promise<HTTPTransportResponse<TResponse>>;
}
