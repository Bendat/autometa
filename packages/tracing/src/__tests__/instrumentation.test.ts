/**
 * A suite whose process is instrumented with OpenTelemetry has its fetch spans injected below the HTTP client:
 * `@opentelemetry/instrumentation-undici` calls `request.addHeader("traceparent", ...)` on the
 * `undici:request:create` diagnostics channel, without looking for one that is there. Two `traceparent` headers are
 * joined by the server into a value no parser accepts, so both traces would be lost. The subscriber here does what that
 * instrumentation does, against Node's own fetch and a real server.
 */
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { keepTraceparent } from "../index";

const OURS = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
const THEIRS = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";

interface Added {
  readonly request: { addHeader(name: string, value: string): void };
}

const instrumentation = (message: unknown): void => {
  const { request } = message as Added;
  request.addHeader("traceparent", THEIRS);
  request.addHeader("tracestate", "vendor=theirs");
};

let server: Server;
let origin: string;
let seen: IncomingMessage["headers"] = {};

beforeAll(async () => {
  server = createServer((request, response) => {
    seen = request.headers;
    response.end("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

afterEach(() => {
  unsubscribe("undici:request:create", instrumentation);
});

const send = async (headers: Record<string, string>): Promise<void> => {
  const release = keepTraceparent(headers["traceparent"] as string);
  try {
    await (await fetch(origin, { headers })).text();
  } finally {
    release();
  }
};

describe("a suite that already sends traceparent through its own instrumentation", () => {
  it("is what the server cannot read, without the guard", async () => {
    subscribe("undici:request:create", instrumentation);
    await (await fetch(origin, { headers: { traceparent: OURS } })).text();
    expect(seen["traceparent"]).toBe(`${OURS}, ${THEIRS}`);
  });

  it("loses to Autometa's: the server gets one traceparent, and none of the other trace's state", async () => {
    subscribe("undici:request:create", instrumentation);
    await send({ traceparent: OURS });
    expect(seen["traceparent"]).toBe(OURS);
    expect(seen["tracestate"]).toBeUndefined();
  });

  it("loses also when it was set up after an earlier traced request, and keeps a state the suite set", async () => {
    await send({ traceparent: OURS });
    subscribe("undici:request:create", instrumentation);
    await send({ traceparent: OURS, tracestate: "vendor=mine" });
    expect(seen["traceparent"]).toBe(OURS);
    expect(seen["tracestate"]).toBe("vendor=mine");
  });

  it("is left alone for a request Autometa does not trace", async () => {
    subscribe("undici:request:create", instrumentation);
    await send({ traceparent: OURS });
    await (await fetch(origin)).text();
    expect(seen["traceparent"]).toBe(THEIRS);
    expect(seen["tracestate"]).toBe("vendor=theirs");
  });

  it("holds for requests in flight at the same time", async () => {
    subscribe("undici:request:create", instrumentation);
    const other = "00-11111111111111111111111111111111-2222222222222222-01";
    await Promise.all([send({ traceparent: OURS }), send({ traceparent: other }), send({ traceparent: OURS })]);
    expect([OURS, other]).toContain(seen["traceparent"]);
  });
});
