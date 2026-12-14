import { HTTP, HTTPError, type HTTPResponse } from "@autometa/autometa";
// Enable HTTP logging via autometa config (logging.http = true) or manually:
// import { createLoggingPlugin } from "@autometa/autometa";
// HTTP.registerSharedPlugin(createLoggingPlugin(console.log));

export type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE" | "PUT";
export type HttpMethodInput = HttpMethod | Lowercase<HttpMethod>;

export interface RequestOptions {
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
  readonly query?: Record<string, unknown>;
  readonly updateHistory?: boolean;
}

/**
 * The Brew Buddy API client of one scenario: the `client` fixture of the suite (see `suite.ts`). It remembers the
 * last response (or the error that replaced it) so the steps after a call can check it.
 */
export class BrewBuddyClient {
  readonly http: HTTP;

  lastResponse?: HTTPResponse<unknown>;
  lastResponseBody?: unknown;
  lastResponseHeaders?: Record<string, string>;
  lastError?: unknown;

  constructor(http: HTTP, baseUrl: string) {
    this.http = http
      .sharedHeader("accept", "application/json")
      .sharedAllowPlainText(true)
      .url(baseUrl);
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
        const error = new HTTPError(
          `Request failed with status ${response.status}`,
          response.request,
          response
        );
        throw error;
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

/** What the request helpers need of a step's world: the `client` fixture. */
export interface ClientWorld {
  readonly app: { readonly client: BrewBuddyClient };
}

export async function performRequest(
  world: ClientWorld,
  method: HttpMethodInput,
  path: string,
  options: RequestOptions = {}
): Promise<void> {
  await world.app.client.perform(method, path, options);
}

export function extractErrorStatus(world: ClientWorld): number | undefined {
  return world.app.client.extractErrorStatus();
}

async function dispatch(client: HTTP, method: HttpMethodInput) {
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

function normalizeHeaders(
  headers: Record<string, string>
): Record<string, string> {
  const normalised: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    normalised[key.toLowerCase()] = String(value);
  }
  return normalised;
}
