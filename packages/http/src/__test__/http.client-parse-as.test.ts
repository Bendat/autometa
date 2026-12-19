import { describe, expect, it } from "vitest";

import { HTTP } from "../http";
import type { HTTPRequest } from "../http-request";
import { httpClient } from "../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

const bytes = (text: string) => new TextEncoder().encode(text);

/** A transport that answers every request with a JSON body sent under `text/plain`: a server that mislabels it. */
function mislabeledServer() {
  const transport: HTTPTransport = {
    async send<TRequest, TResponse>(
      _request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      return {
        status: 200 as StatusCode,
        statusText: "OK",
        headers: { "content-type": "text/plain" },
        data: bytes('{"id":7}') as unknown as TResponse,
      };
    },
  };
  return transport;
}

describe("parseAs as a client setting", () => {
  it("HTTP.create({ parseAs }) reads a mislabelled JSON body as JSON for every request", async () => {
    const http = HTTP.create({ transport: mislabeledServer(), baseUrl: "https://example.test", parseAs: "json" });
    expect((await http.route("x").get()).data).toEqual({ id: 7 });
    expect((await http.route("y").get()).data).toEqual({ id: 7 });
  });

  it("a request's own .parseAs(...) still wins over the client's setting", async () => {
    const http = HTTP.create({ transport: mislabeledServer(), baseUrl: "https://example.test", parseAs: "json" });
    expect((await http.route("x").parseAs("text").get()).data).toBe('{"id":7}');
  });

  it("with({ parseAs }) sets it on the derived client, and null clears an inherited one", async () => {
    const plain = HTTP.create({ transport: mislabeledServer(), baseUrl: "https://example.test" });
    const json = plain.with({ parseAs: "json" });
    expect((await plain.route("x").get()).data).toBe('{"id":7}');
    expect((await json.route("x").get()).data).toEqual({ id: 7 });

    const cleared = json.with({ parseAs: null });
    expect((await cleared.route("x").get()).data).toBe('{"id":7}');
    expect((await json.route("x").get()).data).toEqual({ id: 7 });
  });

  it("httpClient({ parseAs }) reads a step's mislabelled JSON as JSON", async () => {
    const world = { cleanup: { add: () => undefined } };
    const fixture = httpClient({
      transport: mislabeledServer(),
      baseUrl: "https://example.test",
      parseAs: "json",
    });
    const http = (await (fixture as unknown as { factory: (w: unknown) => Promise<HTTP> | HTTP }).factory(world)) as HTTP;
    expect((await http.route("x").get()).data).toEqual({ id: 7 });
  });

  it("httpClient(({ env }) => ({ parseAs })) takes the setting from the options function too", async () => {
    const world = { cleanup: { add: () => undefined }, env: {} };
    const fixture = httpClient(() => ({
      transport: mislabeledServer(),
      baseUrl: "https://example.test",
      parseAs: "json",
    }));
    const http = (await (fixture as unknown as { factory: (w: unknown) => Promise<HTTP> | HTTP }).factory(world)) as HTTP;
    expect((await http.route("x").get()).data).toEqual({ id: 7 });
  });
});
