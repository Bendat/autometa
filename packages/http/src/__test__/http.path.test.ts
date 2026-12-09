import { describe, expect, it } from "vitest";
import { HTTPBuilderError } from "../builder-errors";
import { HTTP, literalPathSymbol } from "../http";
import { pathOf } from "../http-request";
import type { HTTPRequest } from "../http-request";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

/** A client whose transport records the requests it was asked to send. */
function recording() {
  const sent: HTTPRequest<unknown>[] = [];
  const transport: HTTPTransport = {
    async send<TRequest, TResponse>(
      request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      sent.push(request as HTTPRequest<unknown>);
      return { status: 200 as StatusCode, statusText: "OK", headers: {}, data: {} as TResponse };
    },
  };
  return { http: HTTP.create({ transport, baseUrl: "https://example.test/api" }), sent };
}

function caught(run: () => unknown): Error | undefined {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  return undefined;
}

describe("HTTP.path({ ... }): route templates with {placeholders} (D-29 item 3)", () => {
  it("fills a {placeholder} in the route", async () => {
    const { http, sent } = recording();
    await http.route("v1/jobs/{jobId}").path({ jobId: "j_42" }).get();
    expect(sent[0]?.fullUrl).toBe("https://example.test/api/v1/jobs/j_42");
  });

  it("fills placeholders spread over several segments, and several in one segment", async () => {
    const { http, sent } = recording();
    await http.route("v1", "orgs", "{orgId}").route("jobs/{jobId}:{action}").path({ orgId: 7, jobId: "j", action: "cancel" }).post();
    expect(sent[0]?.fullUrl).toBe("https://example.test/api/v1/orgs/7/jobs/j:cancel");
  });

  it("percent-encodes the values", async () => {
    const { http, sent } = recording();
    await http.route("files/{name}").path({ name: "a b/c?d#e%" }).get();
    expect(sent[0]?.fullUrl).toBe("https://example.test/api/files/a%20b%2Fc%3Fd%23e%25");
  });

  it("is a reusable prefix: each call fills it with its own values, and none changes it", async () => {
    const { http, sent } = recording();
    const getJob = http.route("v1/jobs/{jobId}");
    await getJob.path({ jobId: "a" }).get();
    await getJob.path({ jobId: "b" }).get();
    expect(sent.map((request) => request.fullUrl)).toEqual([
      "https://example.test/api/v1/jobs/a",
      "https://example.test/api/v1/jobs/b",
    ]);
  });

  it("allows a route added after .path, with its own placeholders", async () => {
    const { http, sent } = recording();
    await http.route("orgs/{orgId}").path({ orgId: 1 }).route("jobs/{jobId}").path({ jobId: 2 }).get();
    expect(sent[0]?.fullUrl).toBe("https://example.test/api/orgs/1/jobs/2");
    expect(sent[0]?.template).toBe("/orgs/{orgId}/jobs/{jobId}");
  });

  it("gives the request the route template, which is what the ledger records", async () => {
    const { http, sent } = recording();
    await http.route("v1", "jobs", "{jobId}").path({ jobId: "j_42" }).get();
    expect(sent[0]?.template).toBe("/v1/jobs/{jobId}");
  });

  it("keeps a template that was set by hand", async () => {
    const { http, sent } = recording();
    await http.route("jobs/{jobId}").template("/custom/{jobId}").path({ jobId: "x" }).get();
    expect(sent[0]?.template).toBe("/custom/{jobId}");
  });

  it("keeps a template set by hand when a route is added after .path (it is not derived)", async () => {
    const { http, sent } = recording();
    await http.route("jobs/{id}").path({ id: 1 }).template("/custom/{id}").route("details").get();
    expect(sent[0]?.fullUrl).toBe("https://example.test/api/jobs/1/details");
    expect(sent[0]?.template).toBe("/custom/{id}");
  });

  it("keeps a template set by hand before .path, when a route is added after it", async () => {
    const { http, sent } = recording();
    await http.route("jobs/{id}").template("/custom/{id}").path({ id: 1 }).route("details").get();
    expect(sent[0]?.template).toBe("/custom/{id}");
  });

  it("still extends the derived template when no template was set by hand", async () => {
    const { http, sent } = recording();
    await http.route("jobs/{id}").path({ id: 1 }).route("details").get();
    expect(sent[0]?.template).toBe("/jobs/{id}/details");
  });

  it("leaves a route without placeholders alone, and takes an empty .path({})", async () => {
    const { http, sent } = recording();
    await http.route("v1/health").path({}).get();
    expect(sent[0]?.fullUrl).toBe("https://example.test/api/v1/health");
    expect(sent[0]?.template).toBeUndefined();
  });

  it("fails with AM4101 when a placeholder has no value, naming it and the route", () => {
    const { http } = recording();
    const request = http.route("v1/orgs/{orgId}/jobs/{jobId}");
    const error = caught(() => (request as HTTP).path({ jobId: "j" }));
    expect(error).toBeInstanceOf(HTTPBuilderError);
    expect(error).toMatchObject({ name: "HTTPBuilderError", code: "AM4101" });
    expect(error?.message).toMatch(/AM4101.*\/v1\/orgs\/\{orgId\}\/jobs\/\{jobId\}, \{orgId\} has no value/);
  });

  it("fails with AM4101 on an empty value, which would shorten the URL silently", () => {
    const { http } = recording();
    expect(() => (http.route("jobs/{jobId}") as HTTP).path({ jobId: "" })).toThrow(/AM4101.*jobId.*empty/);
  });

  it("fails with AM4102 for a key the route has no placeholder for, and suggests the near miss", () => {
    const { http } = recording();
    const request = http.route("jobs/{jobId}");
    expect(() => (request as HTTP).path({ jobId: "j", extra: 1 })).toThrow(/AM4102.*"extra".*\{jobId\}/);
    expect(() => (request as HTTP).path({ jobID: "j" })).toThrow(/AM4102.*Did you mean "jobId"/);
    expect(() => (http.route("jobs") as HTTP).path({ jobId: "j" })).toThrow(/AM4102.*no \{placeholders\}/);
  });

  it("raises HTTPBuilderError", () => {
    const { http } = recording();
    expect(() => (http.route("jobs/{jobId}") as HTTP).path({})).toThrow(HTTPBuilderError);
  });

  it("refuses to send a request whose route still has a {placeholder}, with AM4101 (a route built at run time)", async () => {
    const { http, sent } = recording();
    const dynamic = ["v1", "jobs", "{jobId}"];
    await expect((http.route(...dynamic) as HTTP).get()).rejects.toThrow(/AM4101.*\{jobId\}.*\.path/);
    expect(sent).toHaveLength(0);
  });

  it("does not mistake braces in a literal path for placeholders", async () => {
    const { http, sent } = recording();
    await http[literalPathSymbol]("/items/{literal}").get();
    // The URL class writes braces percent-encoded; what matters is that the literal path was sent, not refused.
    expect(sent[0]?.fullUrl).toBe("https://example.test/api/items/%7Bliteral%7D");
  });

  it("does not change the client it was called on", async () => {
    const { http, sent } = recording();
    const prefix = http.route("jobs/{jobId}");
    prefix.path({ jobId: "x" });
    await expect((prefix as HTTP).get()).rejects.toThrow(/AM4101/);
    expect(sent).toHaveLength(0);
  });
});

describe("HTTP.path({ ... }) refuses a value that makes a dot segment (AM4108)", () => {
  it.each([".", "..", "%2e%2e", "%2E", ".%2e", "%2E%2e"])("rejects %j, which a URL would resolve to a parent path", (value) => {
    const { http, sent } = recording();
    const error = caught(() => http.route("v1/jobs/{jobId}").path({ jobId: value }));
    expect(error).toBeInstanceOf(HTTPBuilderError);
    expect(error).toMatchObject({ code: "AM4108" });
    expect(error?.message).toContain(`"${value}"`);
    expect(sent).toHaveLength(0);
  });

  it("rejects a dot segment that a route makes of a placeholder with a slash in its segment", async () => {
    const { http, sent } = recording();
    expect(caught(() => http.route("jobs/{id}").path({ id: ".." }))).toMatchObject({ code: "AM4108" });
    expect(sent).toHaveLength(0);
  });

  it("rejects a dot segment that two placeholders in one segment make together", () => {
    const { http } = recording();
    expect(caught(() => http.route("{a}{b}").path({ a: ".", b: "." }))).toMatchObject({ code: "AM4108" });
  });

  it.each(["a.b", "..a", "v1.2", "a..", "..."])("allows %j, which is not a dot segment", async (value) => {
    const { http, sent } = recording();
    await http.route("v1/jobs/{jobId}").path({ jobId: value }).get();
    expect(sent[0]?.fullUrl).toBe(`https://example.test/api/v1/jobs/${value}`);
  });
});

describe("long runs of / stay linear (CodeQL js/polynomial-redos)", () => {
  const LONG = "/".repeat(100_000);

  it("pathOf trims a long run of / from the ends of a segment and keeps one in the middle", () => {
    expect(pathOf([`${LONG}jobs${LONG}`])).toBe("/jobs");
    expect(pathOf([`a${LONG}b`])).toBe(`/a${LONG}b`);
    expect(pathOf([LONG])).toBe("/");
  });

  it("builds the URL from a route segment with a long run of / at each end, and keeps a run in the middle", async () => {
    const { http, sent } = recording();
    await http.route(`${LONG}jobs${LONG}`).get();
    expect(sent[0]?.fullUrl).toBe("https://example.test/api/jobs");
    await http.route(`a${LONG}b`).get();
    expect(sent[1]?.fullUrl).toBe(`https://example.test/api/a${LONG}b`);
  });

  it("trims a long run of / from the base URL's path, as the route is joined to it", async () => {
    const sent: HTTPRequest<unknown>[] = [];
    const transport: HTTPTransport = {
      async send<TRequest, TResponse>(
        request: HTTPRequest<TRequest>,
        _options: HTTPAdditionalOptions<Record<string, unknown>>
      ): Promise<HTTPTransportResponse<TResponse>> {
        sent.push(request as HTTPRequest<unknown>);
        return { status: 200 as StatusCode, statusText: "OK", headers: {}, data: {} as TResponse };
      },
    };
    const http = HTTP.create({ transport, baseUrl: `https://example.test${LONG}api${LONG}` });
    await http.route("jobs").get();
    expect(sent[0]?.fullUrl).toBe("https://example.test/api/jobs");
  });
});
