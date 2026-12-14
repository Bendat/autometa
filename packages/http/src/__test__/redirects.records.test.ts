import { AsyncLocalStorage } from "node:async_hooks";

import { sharedState } from "@autometa/errors";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { HTTP } from "../http";
import { HTTPRequest } from "../http-request";
import { HTTPResponseBuilder } from "../http-response";
import { ledgerPlugin } from "../ledger/ledger";
import { HTTP_EXCHANGE_MEDIA_TYPE, HTTP_EXCHANGE_STRICT_SCHEMA, type HttpExchangeRecord } from "../ledger/record";
import { capturePlugin } from "../runner/capture";
import { formatMappedCheckFailure } from "../steps/format-failure";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { StatusCode } from "../types";
import { assertValidRecord } from "@autometa/messages/testing";

/**
 * What a redirect looks like where an exchange is recorded: the ledger's record, the capture attachment and a failed
 * check. The URLs show the signed-URL parameters masked, whether or not anything was asked.
 */
const SIGNED = "https://storage.example.test/receipts/o_1.pdf?X-Goog-Signature=sig-9f8e7d6c&X-Goog-Credential=cred-1a2b3c&page=1";

const hops = [
  { status: 302, url: "https://cafe.example.test/orders/o_1/receipt", location: "/files/o_1" },
  { status: 302, url: "https://cafe.example.test/files/o_1", location: SIGNED },
];

const attachApi = sharedState<unknown>("@autometa/executor/attach-api", 1, "@autometa/http");
const storage = new AsyncLocalStorage<{ context: object }>();
let attached: { mediaType: string; body: string; name?: string }[] = [];

beforeEach(() => {
  attached = [];
  attachApi.set({
    tryGetAttachmentContext: () => storage.getStore()?.context,
    attach: async (body: string, mediaType: string, options?: { name?: string }) => {
      attached.push({ mediaType, body, ...(options?.name !== undefined ? { name: options.name } : {}) });
    },
  });
});
afterEach(() => attachApi.clear());

const transport: HTTPTransport = {
  async send<_TRequest, TResponse>(): Promise<HTTPTransportResponse<TResponse>> {
    return {
      status: 200 as StatusCode,
      statusText: "OK",
      headers: { "content-type": "application/pdf" },
      data: "pdf" as unknown as TResponse,
      redirects: hops,
    };
  },
};

const call = () =>
  storage.run({ context: { pickle: { id: "p-1" }, step: { id: "s-1", keyword: "When ", text: "I open the receipt" } } }, () =>
    HTTP.create({ transport, plugins: [ledgerPlugin(), capturePlugin()] }).url("https://cafe.example.test").route("orders", "o_1", "receipt").get()
  );

describe("hops on the response", () => {
  it("are on the response the call returns, unmasked, as the transport gave them", async () => {
    const response = await call();
    expect(response.redirects).toEqual(hops);
  });
});

describe("hops in the ledger's record", () => {
  it("lists the status, URL and Location of each hop, with the signed-URL parameters masked", async () => {
    await call();
    const record = JSON.parse(attached.find((entry) => entry.mediaType === HTTP_EXCHANGE_MEDIA_TYPE)?.body ?? "{}") as HttpExchangeRecord;
    expect(record.redirects).toEqual([
      { status: 302, url: "https://cafe.example.test/orders/o_1/receipt", location: "/files/o_1" },
      {
        status: 302,
        url: "https://cafe.example.test/files/o_1",
        location: "https://storage.example.test/receipts/o_1.pdf?X-Goog-Signature=‹masked›&X-Goog-Credential=‹masked›&page=1",
      },
    ]);
    expect(JSON.stringify(record)).not.toContain("sig-9f8e7d6c");
    expect(() => assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, record)).not.toThrow();
  });

  it("has no redirects field for an exchange without hops", async () => {
    const plain: HTTPTransport = { send: async () => ({ status: 200 as StatusCode, statusText: "OK", headers: {}, data: null as never }) };
    await storage.run({ context: { pickle: { id: "p-1" }, step: { id: "s-1", keyword: "When ", text: "x" } } }, () =>
      HTTP.create({ transport: plain, plugins: [ledgerPlugin()] }).url("https://cafe.example.test").get()
    );
    const record = JSON.parse(attached[0]?.body ?? "{}") as HttpExchangeRecord;
    expect("redirects" in record).toBe(false);
  });
});

describe("hops in the capture attachment", () => {
  it("shows each hop and the count, with the signature masked", async () => {
    await call();
    const text = attached.find((entry) => entry.mediaType === "text/plain")?.body ?? "";
    expect(text).toContain("302 → https://cafe.example.test/files/o_1");
    expect(text).toContain("302 → https://storage.example.test/receipts/o_1.pdf?X-Goog-Signature=‹masked›&X-Goog-Credential=‹masked›&page=1");
    expect(text).toContain("200 OK");
    expect(text).toContain("2 redirects");
    expect(text).not.toContain("sig-9f8e7d6c");
    expect(text).not.toContain("cred-1a2b3c");
  });
});

describe("hops in the text of a failed check", () => {
  it("shows the hops between the request and the final response", async () => {
    const request = new HTTPRequest<unknown>({ method: "GET", baseUrl: "https://cafe.example.test", route: ["orders", "o_1", "receipt"] });
    const response = HTTPResponseBuilder.create().status(404).request(request).redirects(hops).data("{}").build();
    const text = await formatMappedCheckFailure({ phrase: "receipt", summary: "must have status 200", detail: "expected 200, received 404", response });
    expect(text).toContain("  → GET https://cafe.example.test/orders/o_1/receipt");
    expect(text).toContain("    302 → https://cafe.example.test/files/o_1");
    expect(text).toContain("    302 → https://storage.example.test/receipts/o_1.pdf?X-Goog-Signature=‹masked›&X-Goog-Credential=‹masked›&page=1");
    expect(text).toMatch(/← 404.*\(2 redirects\)/);
    expect(text).not.toContain("sig-9f8e7d6c");
  });
});
