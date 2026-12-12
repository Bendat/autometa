import { describe, expect, it } from "vitest";

import { HTTP, HTTPError, HTTPPollTimeoutError, HTTPSchemaValidationError, HTTPTransportError, httpClient, httpMatchers } from "../index";
import * as http from "../http";

describe("the HTTP classes through @autometa/core", () => {
  it("exports the error classes as values, so `instanceof` and `toThrow(HTTPError)` work with an import from core alone", () => {
    for (const errorClass of [HTTPError, HTTPTransportError, HTTPSchemaValidationError, HTTPPollTimeoutError]) {
      expect(typeof errorClass).toBe("function");
    }
    expect(Object.getPrototypeOf(HTTPTransportError.prototype)).toBe(HTTPError.prototype);
  });

  it("a client built by core's httpClient is core's HTTP, and its failures are core's HTTPError", async () => {
    // Nothing listens on port 1, so the call fails at once.
    const fixture = httpClient({ baseUrl: "http://127.0.0.1:1" }) as unknown as { factory(world: object): HTTP };
    const client = fixture.factory({ cleanup: { add: () => undefined } });
    expect(client).toBeInstanceOf(HTTP);
    await expect(client.route("probe").get()).rejects.toBeInstanceOf(HTTPError);
    await expect(client.route("probe").get()).rejects.toBeInstanceOf(HTTPTransportError);
  });
});

describe("the HTTP matchers through @autometa/core", () => {
  it("exports httpMatchers beside httpClient, for a tree that opts in with ...httpMatchers", () => {
    expect(Object.keys(httpMatchers)).toEqual(["toHaveStatus", "toHaveHeader", "toBeCacheable", "toHaveCorrelationId"]);
    expect(http.httpMatchers).toBe(httpMatchers);
  });
});
