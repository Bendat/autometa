import { describe, expect, it } from "vitest";

import { HTTP } from "../http";
import type { HTTPRequest } from "../http-request";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { StatusCode } from "../types";

const sentUrls: string[] = [];
const transport: HTTPTransport = {
  async send<TRequest, TResponse>(request: HTTPRequest<TRequest>): Promise<HTTPTransportResponse<TResponse>> {
    sentUrls.push(request.fullUrl);
    return { status: 200 as StatusCode, statusText: "OK", headers: {}, data: {} as TResponse };
  },
};

describe("the query string of a base URL", () => {
  it.each([
    ["is sent as written", "https://files.example.test/cup.jpg?sig=a%2Fb&Expires=300", "https://files.example.test/cup.jpg?sig=a%2Fb&Expires=300"],
    ["is left out when there is none", "https://files.example.test/cup.jpg", "https://files.example.test/cup.jpg"],
  ])("%s", async (_what, baseUrl, url) => {
    await HTTP.create({ transport, baseUrl }).get();

    expect(sentUrls.at(-1)).toBe(url);
  });

  it("is followed by the parameters added to it, with the route on the path", async () => {
    await HTTP.create({ transport, baseUrl: "https://shop.example.test/menu?sig=a%2Fb" }).route("cups").param("size", "large").get();

    expect(sentUrls.at(-1)).toBe("https://shop.example.test/menu/cups?sig=a%2Fb&size=large");
  });
});
