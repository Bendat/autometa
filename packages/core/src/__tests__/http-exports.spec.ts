import { HTTPError as packageHTTPError } from "@autometa/http";
import { describe, expect, it } from "vitest";

import * as root from "../index";
import * as http from "../http";

const httpNamesNotInRoot = [
  "HTTP",
  "HTTPError",
  "HTTPResponse",
  "httpClient",
  "httpMatchers",
  "capturePlugin",
  "createFetchTransport",
  "createAxiosTransport",
  "scenarioExchanges",
];

describe("the root of @autometa/core exports nothing of HTTP", () => {
  it("has none of the HTTP values, the runner's fixture and matchers included", () => {
    for (const name of httpNamesNotInRoot) {
      expect(name in root, `${name} should not be exported from the root`).toBe(false);
    }
  });
});

describe("@autometa/core/http keeps the HTTP module", () => {
  it("exports the client, its errors, its matchers and its capture plugin", () => {
    expect(typeof http.HTTP).toBe("function");
    expect(typeof http.httpClient).toBe("function");
    expect(typeof http.capturePlugin).toBe("function");
    expect(http.httpMatchers).toBeDefined();
    expect(typeof http.HTTPError).toBe("function");
  });

  it("re-exports the same error classes as @autometa/http, so `instanceof` agrees across both imports", () => {
    expect(http.HTTPError).toBe(packageHTTPError);
    expect(Object.getPrototypeOf(http.HTTPTransportError.prototype)).toBe(http.HTTPError.prototype);
  });

  it("a client built by the subpath's httpClient is HTTP, and its failures are HTTPError", async () => {
    // Nothing listens on port 1, so the call fails at once.
    const fixture = http.httpClient({ baseUrl: "http://127.0.0.1:1" }) as unknown as { factory(world: object): http.HTTP };
    const client = fixture.factory({ cleanup: { add: () => undefined } });
    expect(client).toBeInstanceOf(http.HTTP);
    await expect(client.route("probe").get()).rejects.toBeInstanceOf(http.HTTPError);
    await expect(client.route("probe").get()).rejects.toBeInstanceOf(http.HTTPTransportError);
  });
});

describe("the HTTP matchers through @autometa/core/http", () => {
  it("exports httpMatchers beside httpClient, for a tree that opts in with ...httpMatchers", () => {
    expect(Object.keys(http.httpMatchers)).toEqual(["toHaveStatus", "toHaveHeader", "toBeCacheable", "toHaveCorrelationId"]);
  });
});
