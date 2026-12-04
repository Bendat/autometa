import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { performance } from "node:perf_hooks";

/**
 * A request as the server saw it. `at` is a monotonic timestamp
 * (`performance.now()`), so gaps between requests measure the client's real
 * waits without depending on the wall clock.
 */
export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
  readonly at: number;
}

export interface RequestContext {
  /** Requests received so far for this path, including the current one (1-based). */
  readonly count: number;
  readonly request: RecordedRequest;
}

export type Handler = (
  context: RequestContext,
  res: ServerResponse,
  req: IncomingMessage
) => void | Promise<void>;

export interface LocalServer {
  /** Base URL such as `http://127.0.0.1:53211`. */
  readonly url: string;
  readonly requests: RecordedRequest[];
  /** Requests received for one path, in arrival order. */
  requestsTo(path: string): RecordedRequest[];
  /** Milliseconds between consecutive requests to one path. */
  gapsBetween(path: string): number[];
  close(): Promise<void>;
}

/**
 * Starts a real HTTP server on an ephemeral loopback port. Every request is
 * recorded and handed to `handler`. No external network is used.
 */
export async function startLocalServer(handler: Handler): Promise<LocalServer> {
  const requests: RecordedRequest[] = [];
  const counts = new Map<string, number>();

  const server = createServer((req, res) => {
    const at = performance.now();
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      const count = (counts.get(path) ?? 0) + 1;
      counts.set(path, count);
      const request: RecordedRequest = {
        method: req.method ?? "GET",
        path,
        headers: req.headers,
        body: Buffer.concat(chunks).toString("utf8"),
        at,
      };
      requests.push(request);
      Promise.resolve(handler({ count, request }, res, req)).catch((error) => {
        if (!res.headersSent) {
          sendJson(res, 500, { error: String(error) });
        }
      });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const requestsTo = (path: string) => requests.filter((r) => r.path === path);

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    requestsTo,
    gapsBetween(path) {
      const times = requestsTo(path).map((r) => r.at);
      return times.slice(1).map((time, index) => time - (times[index] as number));
    },
    close() {
      // Drop keep-alive and deliberately hung connections so close() resolves.
      server.closeAllConnections();
      return new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    },
  };
}

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): void {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

/**
 * Resolves to a loopback URL on which nothing is listening, so requests to it
 * fail with a connection error (ECONNREFUSED).
 */
export async function unusedLocalUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}
