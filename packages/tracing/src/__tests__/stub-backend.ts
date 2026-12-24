/**
 * A trace backend and a traced service in one in-process server, for tests. It takes OTLP/HTTP JSON at
 * `POST /v1/traces` and serves `GET /api/v3/traces/{id}` as Jaeger does. Every other path is the service under test:
 * it makes a server span as a child of the request's `traceparent` and sends it to the backend a moment later.
 */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

export interface StubSpan {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly name: string;
  readonly kind: number;
  readonly startTimeUnixNano: string;
  readonly endTimeUnixNano: string;
  readonly attributes: Record<string, unknown>;
  readonly status?: { readonly code?: number; readonly message?: string };
  /** The resource's `service.name`. */
  readonly service: string;
}

export interface StubBackend {
  readonly url: string;
  /** Every span received, in the order it arrived. */
  readonly spans: StubSpan[];
  /** The headers of every export the backend received. */
  readonly exports: Record<string, string | string[] | undefined>[];
  /** Resolves once the service's own spans have been sent. */
  settled(): Promise<void>;
  close(): Promise<void>;
}

interface OtlpValue {
  readonly stringValue?: string;
  readonly intValue?: string;
  readonly arrayValue?: { readonly values: readonly OtlpValue[] };
}

interface OtlpKeyValue {
  readonly key: string;
  readonly value: OtlpValue;
}

interface OtlpBody {
  readonly resourceSpans: readonly {
    readonly resource?: { readonly attributes?: readonly OtlpKeyValue[] };
    readonly scopeSpans: readonly {
      readonly spans: readonly (Omit<StubSpan, "attributes" | "service"> & { readonly attributes?: readonly OtlpKeyValue[] })[];
    }[];
  }[];
}

const valueOf = (value: OtlpValue): unknown =>
  value.arrayValue ? value.arrayValue.values.map(valueOf) : (value.intValue === undefined ? value.stringValue : Number(value.intValue));

const attributesOf = (pairs: readonly OtlpKeyValue[] | undefined): Record<string, unknown> =>
  Object.fromEntries((pairs ?? []).map(({ key, value }) => [key, valueOf(value)]));

const bodyOf = async (request: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
};

export async function startStubBackend(): Promise<StubBackend> {
  const spans: StubSpan[] = [];
  const exports: Record<string, string | string[] | undefined>[] = [];
  const sending = new Set<Promise<unknown>>();
  let url = "";

  const serverSpan = (traceparent: string, path: string): void => {
    const [, traceId, parentSpanId, flags] = traceparent.split("-");
    if (!traceId || !parentSpanId || flags !== "01") {
      return;
    }
    const now = `${Date.now()}000000`;
    const body = {
      resourceSpans: [
        {
          resource: { attributes: [{ key: "service.name", value: { stringValue: "orders-service" } }] },
          scopeSpans: [
            {
              spans: [
                { traceId, spanId: randomBytes(8).toString("hex"), parentSpanId, name: `handle ${path}`, kind: 2, startTimeUnixNano: now, endTimeUnixNano: now },
              ],
            },
          ],
        },
      ],
    };
    const sent: Promise<unknown> = new Promise((resolve) => setTimeout(resolve, 10))
      .then(() => fetch(`${url}/v1/traces`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }))
      .finally(() => sending.delete(sent));
    sending.add(sent);
  };

  const server = createServer((request, response) => {
    void (async () => {
      const { pathname, searchParams } = new URL(request.url ?? "/", "http://stub");
      if (request.method === "POST" && pathname === "/v1/traces") {
        const body = JSON.parse(await bodyOf(request)) as OtlpBody;
        for (const resource of body.resourceSpans) {
          const service = String(attributesOf(resource.resource?.attributes)["service.name"] ?? "");
          if (service !== "orders-service") {
            exports.push(request.headers);
          }
          for (const scope of resource.scopeSpans) {
            for (const span of scope.spans) {
              spans.push({ ...span, attributes: attributesOf(span.attributes), service });
            }
          }
        }
        response.writeHead(200, { "content-type": "application/json" }).end("{}");
        return;
      }
      const trace = /^\/api\/v3\/traces\/([0-9a-f]{32})$/.exec(pathname)?.[1];
      if (trace !== undefined) {
        const found = spans.filter((span) => span.traceId === trace);
        response
          .writeHead(found.length > 0 ? 200 : 404, { "content-type": "application/json" })
          .end(JSON.stringify({ result: { resourceSpans: [{ scopeSpans: [{ spans: found }] }] } }));
        return;
      }
      const traceparent = request.headers["traceparent"];
      if (typeof traceparent === "string") {
        serverSpan(traceparent, pathname);
      }
      response.writeHead(Number(searchParams.get("status") ?? 200), { "content-type": "application/json" }).end(`{"ok":true}`);
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url,
    spans,
    exports,
    settled: async () => {
      await Promise.all([...sending]);
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
