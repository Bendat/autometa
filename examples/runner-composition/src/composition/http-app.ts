import { HTTPError, type HTTPResponse } from "@autometa/http";
import type { HttpClient } from "@autometa/http/runner";

export type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE" | "PUT";
export type HttpMethodInput = HttpMethod | Lowercase<HttpMethod>;

export interface RequestOptions {
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
  readonly query?: Record<string, unknown>;
  readonly updateHistory?: boolean;
}

/**
 * The app of one scenario, built by the `api` fixture of the suite (see `suite.ts`): the request helper the steps call
 * as `app.api`. It wraps the `http` client the tree gives it, adds the headers every call sends, and remembers the last
 * response, or the error that replaced it.
 */
export class BrewBuddyHttpApp {
  readonly http: HttpClient;

  lastResponse?: HTTPResponse<unknown>;
  lastResponseBody?: unknown;
  lastResponseHeaders?: Record<string, string>;
  lastError?: unknown;

  constructor(http: HttpClient) {
    this.http = http
      .sharedHeader("accept", "application/json")
      .sharedAllowPlainText(true);
  }

  request(method: HttpMethodInput, path: string, options: RequestOptions = {}) {
    const segments = normalisePath(path);
    const client = this.http
      .route(...segments)
      .headers(options.headers ?? {})
      .params(options.query ?? {})
      .data(options.body);

    return dispatch(client, method);
  }

  async perform(method: HttpMethodInput, path: string, options: RequestOptions = {}) {
    try {
      const response = await this.request(method, path, options);
      if (options.updateHistory !== false) {
        this.lastResponse = response;
        this.lastResponseBody = response.data;
        this.lastResponseHeaders = normalizeHeaders(response.headers ?? {});
        delete this.lastError;
      }
      if (response.status >= 400) {
        throw new HTTPError(
          `Request failed with status ${response.status}`,
          response.request,
          response
        );
      }
    } catch (error) {
      if (options.updateHistory !== false) {
        delete this.lastResponse;
        delete this.lastResponseBody;
        delete this.lastResponseHeaders;
        this.lastError = error;
      }
      throw error;
    }
  }

  extractErrorStatus(): number | undefined {
    const error = this.lastError;
    if (error instanceof HTTPError && error.response) {
      const status = error.response.status;
      this.lastResponse = error.response;
      this.lastResponseBody = error.response.data;
      this.lastResponseHeaders = normalizeHeaders(error.response.headers ?? {});
      return status;
    }
    return undefined;
  }
}

async function dispatch(client: HttpClient, method: HttpMethodInput) {
  switch (method.toLowerCase()) {
    case "get":
      return client.get();
    case "post":
      return client.post();
    case "put":
      return client.put();
    case "patch":
      return client.patch();
    case "delete":
      return client.delete();
    default:
      throw new Error(`Unsupported HTTP method: ${method}`);
  }
}

function normalisePath(path: string): string[] {
  const trimmed = path.trim();
  if (!trimmed) {
    return [];
  }
  const url = trimmed.startsWith("/") ? trimmed.slice(1) : trimmed;
  return url.split("/").filter(Boolean);
}

function normalizeHeaders(headers: Record<string, string>): Record<string, string> {
  const normalised: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    normalised[key.toLowerCase()] = String(value);
  }
  return normalised;
}
