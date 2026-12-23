import { sharedState } from "@autometa/errors";
import axios from "axios";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { clearSecrets, registerSecrets } from "@autometa/env";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAxiosTransport } from "./recipes/axios-transport";
import { createFetchTransport } from "../fetch-transport";
import { HTTP, HTTPTransportError } from "../http";
import type { HTTPRequest } from "../http-request";
import { httpClient } from "../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions } from "../types";

/**
 * A local address with nothing listening on it: connecting is refused at once. Found by binding a port and closing it,
 * because fetch refuses the well-known discard port 9 ("bad port") before it connects.
 */
let HOST = "";
let ORIGIN = "";

beforeAll(async () => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  HOST = `127.0.0.1:${port}`;
  ORIGIN = `http://${HOST}`;
});

function failing(error: unknown): HTTPTransport {
  return {
    async send<TRequest, TResponse>(
      _request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      throw error;
    },
  };
}

async function rejection(run: () => Promise<unknown>): Promise<HTTPTransportError> {
  const error = await run().then(
    () => undefined,
    (thrown: unknown) => thrown
  );
  expect(error).toBeInstanceOf(HTTPTransportError);
  return error as HTTPTransportError;
}

describe("HTTPTransportError message", () => {
  it("names the method, the URL and the system error for a refused connection (fetch)", async () => {
    const client = HTTP.create({ transport: createFetchTransport() }).url(ORIGIN).route("x");
    const error = await rejection(() => client.get());
    expect(error.message).toBe(`GET ${ORIGIN}/x failed: connect ECONNREFUSED`);
    expect(error.method).toBe("GET");
    expect(error.url).toBe(`${ORIGIN}/x`);
    expect(error.cause).toBeInstanceOf(TypeError);
    expect(((error.cause as Error).cause as { code?: string }).code).toBe("ECONNREFUSED");
  });

  it("names the method, the URL and the system error for a refused connection (axios)", async () => {
    const client = HTTP.create({ transport: createAxiosTransport(axios) }).url(ORIGIN).route("x");
    const error = await rejection(() => client.post({ data: { a: 1 } }));
    expect(error.message).toBe(`POST ${ORIGIN}/x failed: connect ECONNREFUSED`);
    expect(error.method).toBe("POST");
    expect(error.url).toBe(`${ORIGIN}/x`);
    expect(error.cause).toBeInstanceOf(Error);
  });

  it("names the host for a name that does not resolve", async () => {
    const dns = Object.assign(new Error("getaddrinfo ENOTFOUND nowhere.invalid"), {
      code: "ENOTFOUND",
      syscall: "getaddrinfo",
      hostname: "nowhere.invalid",
    });
    const client = HTTP.create({ transport: failing(dns) }).url("https://nowhere.invalid").route("v1", "jobs");
    const error = await rejection(() => client.get());
    expect(error.message).toBe("GET https://nowhere.invalid/v1/jobs failed: getaddrinfo ENOTFOUND nowhere.invalid");
  });

  it("reads the system error from the cause of a fetch failure", async () => {
    const inner = Object.assign(new Error(`connect ECONNREFUSED ${HOST}`), { code: "ECONNREFUSED", syscall: "connect" });
    const fetchImpl = async () => {
      throw new TypeError("fetch failed", { cause: inner });
    };
    const client = HTTP.create({ transport: createFetchTransport(fetchImpl) }).url(ORIGIN).route("x");
    const error = await rejection(() => client.get());
    expect(error.message).toBe(`GET ${ORIGIN}/x failed: connect ECONNREFUSED`);
    expect((error.cause as Error).cause).toBe(inner);
  });

  it("falls back to the original message, then to a fixed phrase", async () => {
    const plain = HTTP.create({ transport: failing(new Error("network down")) }).url("https://example.com").route("a");
    expect((await rejection(() => plain.get())).message).toBe("GET https://example.com/a failed: network down");

    const empty = HTTP.create({ transport: failing(new Error("")) }).url("https://example.com").route("a");
    expect((await rejection(() => empty.get())).message).toBe("GET https://example.com/a failed: the request did not complete");

    const nothing = HTTP.create({ transport: failing(undefined) }).url("https://example.com").route("a");
    expect((await rejection(() => nothing.get())).message).toBe("GET https://example.com/a failed: the request did not complete");
  });

  it("reads sensibly for an abort that happens before the request is sent", async () => {
    const controller = new AbortController();
    controller.abort();
    const client = HTTP.create({ transport: createFetchTransport() }).url(ORIGIN).route("x");
    const error = await rejection(() => client.get({ signal: controller.signal }));
    expect(error.message).toBe(`GET ${ORIGIN}/x failed: the request was aborted`);
  });

  it("reads sensibly for an abort that happens while the request is in flight", async () => {
    const controller = new AbortController();
    const hanging = {
      async send(_request: HTTPRequest<unknown>, options: HTTPAdditionalOptions<Record<string, unknown>>) {
        await new Promise<never>((_, reject) => {
          options.signal?.addEventListener("abort", () => reject(options.signal?.reason));
        });
        throw new Error("unreachable");
      },
    } as unknown as HTTPTransport;
    const client = HTTP.create({ transport: hanging }).url("https://example.com").route("slow");
    const pending = rejection(() => client.get({ signal: controller.signal }));
    controller.abort();
    const error = await pending;
    expect(error.message).toBe("GET https://example.com/slow failed: the request was aborted");
  });

  it("keeps a timeout's own message", async () => {
    const timeout = Object.assign(new Error("Request timed out after 5 ms"), { name: "AbortError" });
    const client = HTTP.create({ transport: failing(timeout) }).url("https://example.com").route("slow");
    const error = await rejection(() => client.get());
    expect(error.message).toBe("GET https://example.com/slow failed: Request timed out after 5 ms");
  });

  it("never shows the userinfo of a URL, in the message or in the url", async () => {
    const client = HTTP.create({ transport: createFetchTransport() }).url(`http://user:pass@${HOST}`).route("x");
    const error = await rejection(() => client.get());
    expect(error.message).toContain(`GET ${ORIGIN}/x failed: `);
    expect(error.message).not.toContain("user");
    expect(error.message).not.toContain("pass@");
    expect(error.url).toBe(`${ORIGIN}/x`);
  });

  it("never shows the userinfo of a URL on axios either", async () => {
    const client = HTTP.create({ transport: createAxiosTransport(axios) }).url(`http://user:pass@${HOST}`).route("x");
    const error = await rejection(() => client.get());
    expect(error.message).toBe(`GET ${ORIGIN}/x failed: connect ECONNREFUSED`);
  });
});

describe("HTTPTransportError masks secrets", () => {
  const SECRET = "synthetic-secret-token-456";
  const redactor = sharedState<unknown>("@autometa/http/value-redactor", 1, "@autometa/http");

  beforeEach(() => {
    registerSecrets({ TOKEN: SECRET });
    httpClient().factory({ cleanup: { add: () => undefined } } as never);
  });
  afterEach(() => {
    clearSecrets();
    redactor.clear();
  });

  it("masks a registered secret in the query string", async () => {
    const client = HTTP.create({ transport: failing(new Error("connect ECONNREFUSED")) })
      .url("https://example.com")
      .route("jobs")
      .params({ key: SECRET });
    const error = await rejection(() => client.get());
    expect(error.message).not.toContain(SECRET);
    expect(decodeURIComponent(error.message)).toContain("‹TOKEN›");
    expect(error.url).not.toContain(SECRET);
  });

  it("masks a registered secret that the cause's own message repeats", async () => {
    const client = HTTP.create({ transport: failing(new Error(`bad token ${SECRET}`)) })
      .url("https://example.com")
      .route("jobs");
    const error = await rejection(() => client.get());
    expect(error.message).not.toContain(SECRET);
    expect(error.message).toContain("‹TOKEN›");
  });

  it("masks a registered secret in the host a system error names", async () => {
    const host = `${SECRET}.example.invalid`;
    const dns = Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), {
      code: "ENOTFOUND",
      syscall: "getaddrinfo",
      hostname: host,
    });
    const client = HTTP.create({ transport: failing(dns) }).url(`https://${host}`).route("jobs");
    const error = await rejection(() => client.get());
    expect(error.message).not.toContain(SECRET);
    expect(error.message).toMatch(/ failed: getaddrinfo ENOTFOUND ‹TOKEN›\.example\.invalid$/);
  });

  it("never shows userinfo, with a secret in the query string as well", async () => {
    const client = HTTP.create({ transport: createFetchTransport() })
      .url(`http://user:pass@${HOST}`)
      .route("x")
      .params({ key: SECRET });
    const error = await rejection(() => client.get());
    expect(error.message).not.toContain(SECRET);
    expect(error.message).not.toContain("pass@");
    expect(error.message).not.toContain("user:");
    expect(decodeURIComponent(error.message)).toContain("‹TOKEN›");
  });
});

/** A transport error for a cause with the given message and no system error, so the message shows that text. */
async function reasonFor(text: string): Promise<string> {
  const client = HTTP.create({ transport: failing(new Error(text)) }).url("https://example.com").route("a");
  const error = await rejection(() => client.get());
  return error.message.slice("GET https://example.com/a failed: ".length);
}

describe("userinfo in a cause's message", () => {
  it("cuts the userinfo of each URL in a message that holds two", async () => {
    expect(await reasonFor("see http://user:pw@host1.test/a and https://u2:p2@host2.test/b now")).toBe(
      "see http://host1.test/a and https://host2.test/b now"
    );
  });

  it("keeps an @ in the path or the query, which is not userinfo", async () => {
    expect(await reasonFor("fetch https://example.com/a@b?c=d@e failed")).toBe("fetch https://example.com/a@b?c=d@e failed");
    expect(await reasonFor("http://example.com/x?email=me@x.com")).toBe("http://example.com/x?email=me@x.com");
  });

  it("cuts userinfo that holds an @ inside it, through the last @ before the host", async () => {
    expect(await reasonFor("http://us%40er:pw@host.test/x")).toBe("http://host.test/x");
  });

  it("finishes fast on long hostile input", async () => {
    const inputs = [
      "a".repeat(50_000),
      `${"a".repeat(50_000)}://${"b".repeat(50_000)}`,
      `${"a".repeat(50_000)}://u:p@h`,
      "://@".repeat(12_500),
      `http://${"a".repeat(50_000)}`,
    ];
    for (const input of inputs) {
      const started = performance.now();
      const reason = await reasonFor(input);
      expect(performance.now() - started).toBeLessThan(1_000);
      expect(reason.length).toBeGreaterThan(0);
    }
    expect(await reasonFor(`${"a".repeat(50_000)}://${"b".repeat(50_000)}`)).toBe(
      `${"a".repeat(50_000)}://${"b".repeat(50_000)}`
    );
  });
});

describe("a malformed URL", () => {
  const SECRET = "synthetic-secret-token-789";
  const redactor = sharedState<unknown>("@autometa/http/value-redactor", 1, "@autometa/http");

  beforeAll(() => {
    // Nothing to set up here: the view is installed per test where a secret is registered.
  });
  afterEach(() => {
    clearSecrets();
    redactor.clear();
  });

  it("still gives an HTTPTransportError on fetch, whose cause is the original TypeError", async () => {
    const client = HTTP.create({ transport: createFetchTransport() }).url("https://bad host").route("x");
    const error = await rejection(() => client.get());
    expect(error.cause).toBeInstanceOf(TypeError);
    expect((error.cause as Error).message).toBe("Invalid URL");
    expect(error.message).toBe("GET https://bad host/x failed: ERR_INVALID_URL");
  });

  it("still gives an HTTPTransportError on axios, whose cause is the original TypeError", async () => {
    const client = HTTP.create({ transport: createAxiosTransport(axios) }).url("https://bad host").route("x");
    const error = await rejection(() => client.get());
    expect(error.cause).toBeInstanceOf(TypeError);
    expect((error.cause as Error).message).toBe("Invalid URL");
    expect(error.message).toBe("GET https://bad host/x failed: ERR_INVALID_URL");
  });

  it("keeps the error retryable: shouldRetryRequest still sees it", async () => {
    const client = HTTP.create({ transport: createFetchTransport() }).url("https://bad host").route("x");
    const error = await rejection(() => client.get());
    const retrying = client as unknown as {
      shouldRetryRequest(error: unknown, policy: unknown, attempt: number, request: unknown): Promise<unknown>;
    };
    expect(await retrying.shouldRetryRequest(error, { attempts: 3, delay: 0 }, 1, error.request)).toBe(true);
  });

  it("never shows a registered secret that sits in the malformed URL", async () => {
    registerSecrets({ TOKEN: SECRET });
    httpClient().factory({ cleanup: { add: () => undefined } } as never);
    const client = HTTP.create({ transport: createFetchTransport() })
      .url(`https://${SECRET} bad host`)
      .route("x");
    const error = await rejection(() => client.get());
    expect(error.message).not.toContain(SECRET);
    expect(error.message).toContain("‹TOKEN›");
  });
});
