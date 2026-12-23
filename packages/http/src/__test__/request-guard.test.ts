import { afterEach, describe, expect, it } from "vitest";

import { HTTP } from "../http";
import type { HTTPRequest } from "../http-request";
import { installRequestGuard, type GuardedRequest } from "../request-guard";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";

/** A transport that answers 200 to everything and remembers what it was asked to send. */
const recording = (): { transport: HTTPTransport; sent: string[] } => {
  const sent: string[] = [];
  const transport: HTTPTransport = {
    send<TRequest, TResponse>(request: HTTPRequest<TRequest>): Promise<HTTPTransportResponse<TResponse>> {
      sent.push(request.fullUrl);
      return Promise.resolve({ status: 200, statusText: "OK", headers: {}, data: undefined as TResponse });
    },
  };
  return { transport, sent };
};

/** Lets through only the café on the loopback port, as a load's allow-list would. */
const onlyTheCafe = (seen: GuardedRequest[]) => (request: GuardedRequest) => {
  seen.push(request);
  if (request.url.origin !== "http://127.0.0.1:4000") {
    throw new Error(`refused: ${request.url.origin}`);
  }
};

let uninstall: (() => void) | undefined;
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
});

describe("the request guard", () => {
  it("is asked about every request before the transport, and a refusal sends nothing", async () => {
    const seen: GuardedRequest[] = [];
    uninstall = installRequestGuard(onlyTheCafe(seen));
    const { transport, sent } = recording();
    const client = HTTP.create({ transport });

    await client.url("http://127.0.0.1:4000").route("menu").get();
    await expect(client.url("https://elsewhere.example.test").route("menu").post()).rejects.toThrow(
      "refused: https://elsewhere.example.test"
    );

    expect(sent).toEqual(["http://127.0.0.1:4000/menu"]);
    expect(seen.map((request) => `${request.method} ${request.url.href}`)).toEqual([
      "GET http://127.0.0.1:4000/menu",
      "POST https://elsewhere.example.test/menu",
    ]);
  });

  it("is not there unless installed, and its uninstall puts back the one before it", async () => {
    const { transport, sent } = recording();
    const client = HTTP.create({ transport });
    await client.url("https://elsewhere.example.test").route("menu").get();

    const outer: GuardedRequest[] = [];
    const removeOuter = installRequestGuard(onlyTheCafe(outer));
    const removeInner = installRequestGuard(() => undefined);
    await client.url("https://elsewhere.example.test").route("menu").get();
    removeInner();
    await expect(client.url("https://elsewhere.example.test").route("menu").get()).rejects.toThrow("refused");
    removeOuter();
    await client.url("https://elsewhere.example.test").route("menu").get();

    expect(sent).toHaveLength(3);
    expect(outer).toHaveLength(1);
  });
});
