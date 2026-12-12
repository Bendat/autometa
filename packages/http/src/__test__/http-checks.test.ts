import { describe, expect, it } from "vitest";

import {
  checkBeCacheable,
  checkHaveCorrelationId,
  checkHaveHeader,
  checkHaveStatus,
  httpChecks,
} from "../assertions/http-checks";
import { HTTPBuilderError } from "../builder-errors";

/**
 * The four checks behind the HTTP matchers, as pure functions of a response: whether it passes, the sentence a failure
 * says (a function of `negated`) and what a failure shows. They import nothing from the suite tree.
 */
const response = (status: number, headers: Record<string, string> = {}) => ({ status, headers });

describe("checkHaveStatus: the grammar of res.expect(...)", () => {
  it("takes a code, a class, a reason name, a comparison, and a list meaning any of", () => {
    expect(checkHaveStatus(response(201), 201).pass).toBe(true);
    expect(checkHaveStatus(response(201), 200).pass).toBe(false);
    expect(checkHaveStatus(response(201), "2xx").pass).toBe(true);
    expect(checkHaveStatus(response(404), "2xx").pass).toBe(false);
    expect(checkHaveStatus(response(201), "Created").pass).toBe(true);
    expect(checkHaveStatus(response(201), "created").pass).toBe(true);
    expect(checkHaveStatus(response(499), "<500").pass).toBe(true);
    expect(checkHaveStatus(response(500), "<500").pass).toBe(false);
    expect(checkHaveStatus(response(404), ">=400").pass).toBe(true);
    expect(checkHaveStatus(response(204), [200, 204]).pass).toBe(true);
    expect(checkHaveStatus(response(302), [200, "3xx"]).pass).toBe(true);
  });

  it("reads a list of two numbers as either, where it used to be a range", () => {
    expect(checkHaveStatus(response(200), [200, 299]).pass).toBe(true);
    expect(checkHaveStatus(response(299), [200, 299]).pass).toBe(true);
    expect(checkHaveStatus(response(250), [200, 299]).pass).toBe(false);
  });

  it("says what was expected in the sentence, whichever way the check is negated, and shows the status", () => {
    const verdict = checkHaveStatus(response(500), [200, "Created"]);
    expect(verdict.message(false)).toBe("Expected response status to be 200 or 201 (Created)");
    expect(verdict.message(true)).toBe("Expected response status not to be 200 or 201 (Created)");
    expect(verdict.actual).toBe(500);
    expect(verdict.expected).toBe("200 or 201 (Created)");
  });

  it("refuses an expectation that is none, with AM4104 naming toHaveStatus", () => {
    const refuse = (expected: unknown) => {
      try {
        checkHaveStatus(response(200), expected as never);
      } catch (error) {
        return error as Error;
      }
      throw new Error("expected AM4104");
    };
    expect(refuse("Creatd")).toBeInstanceOf(HTTPBuilderError);
    expect(refuse("Creatd").message).toMatch(/^AM4104.*toHaveStatus\(\.\.\.\) was given "Creatd".*Did you mean "Created"\?/);
    expect(refuse(99).message).toMatch(/toHaveStatus\(\.\.\.\) was given 99, which is not an HTTP status/);
    expect(refuse([]).message).toMatch(/toHaveStatus\(\.\.\.\) was given an empty list/);
    expect(refuse({ min: 200, max: 299 }).message).toMatch(/toHaveStatus\(\.\.\.\) takes a status/);
    expect(refuse((status: number) => status === 200).message).toMatch(/toHaveStatus\(\.\.\.\) takes a status/);
    expect(refuse(["2xx", "6xx"]).message).toMatch(/toHaveStatus\(\.\.\.\) was given "6xx"/);
  });
});

describe("checkHaveHeader", () => {
  it("passes on presence, in any casing, from a record or a Headers", () => {
    expect(checkHaveHeader(response(200, { ETag: "abc" }), "etag").pass).toBe(true);
    expect(checkHaveHeader({ status: 200, headers: new Headers({ "X-Id": "1" }) }, "x-id").pass).toBe(true);
    expect(checkHaveHeader(response(200), "etag").pass).toBe(false);
  });

  it("matches a value as text, a RegExp, a list the comma list holds, or a predicate", () => {
    const res = response(200, { vary: "accept, accept-encoding" });
    expect(checkHaveHeader(res, "vary", "accept, accept-encoding").pass).toBe(true);
    expect(checkHaveHeader(res, "vary", /encoding/).pass).toBe(true);
    expect(checkHaveHeader(res, "vary", ["accept-encoding"]).pass).toBe(true);
    expect(checkHaveHeader(res, "vary", ["origin"]).pass).toBe(false);
    expect(checkHaveHeader(res, "vary", (value) => value.startsWith("accept")).pass).toBe(true);
    expect(checkHaveHeader(res, "missing", /x/).pass).toBe(false);
  });

  it("shows the header's value, or that it is missing, and the sentences it always had", () => {
    const res = response(200, { etag: "abc" });
    const present = checkHaveHeader(res, "ETag", "zzz");
    expect(present.actual).toBe("abc");
    expect(present.expected).toBe("zzz");
    expect(present.message(false)).toBe("Expected header ETag to match");
    expect(present.message(true)).toBe("Expected header ETag not to match");
    const missing = checkHaveHeader(res, "location");
    expect(missing.actual).toBe("<missing>");
    expect(missing.expected).toBe("location");
    expect(missing.message(false)).toBe("Expected response to include header location");
    expect(missing.message(true)).toBe("Expected response not to include header location");
  });

  it("never puts the response, or another header, in what a failure shows", () => {
    const res = { status: 200, headers: { authorization: "Bearer tkn-1", etag: "abc" }, request: { headers: { authorization: "Bearer tkn-2" } } };
    const verdict = checkHaveHeader(res, "etag", "zzz");
    expect(JSON.stringify([verdict.actual, verdict.expected, verdict.message(false), verdict.message(true)])).not.toMatch(/tkn|authorization/i);
  });
});

describe("checkBeCacheable", () => {
  it("needs Cache-Control and no no-store or no-cache, and the directives asked for", () => {
    expect(checkBeCacheable(response(200, { "cache-control": "public, max-age=60" })).pass).toBe(true);
    expect(checkBeCacheable(response(200, { "cache-control": "public, max-age=60" }), { cacheability: "public", maxAge: { min: 30 } }).pass).toBe(true);
    expect(checkBeCacheable(response(200, { "cache-control": "private, max-age=60" }), { cacheability: "public" }).pass).toBe(false);
    expect(checkBeCacheable(response(200, { "cache-control": "no-store" })).pass).toBe(false);
    expect(checkBeCacheable(response(200, { "cache-control": "max-age=60, must-revalidate, immutable" }), { revalidate: true, immutable: true, maxAge: 60 }).pass).toBe(true);
    expect(checkBeCacheable(response(200, { "cache-control": "s-maxage=10" }), { sMaxAge: 10 }).pass).toBe(true);
    expect(checkBeCacheable(response(200)).pass).toBe(false);
  });

  it("shows the parsed directives, or that the header is missing", () => {
    const verdict = checkBeCacheable(response(200, { "cache-control": "no-store, max-age=0" }), { maxAge: 10 });
    expect(verdict.actual).toEqual({ "no-store": true, "max-age": "0" });
    expect(verdict.expected).toEqual({ maxAge: 10 });
    expect(verdict.message(false)).toBe("Expected response to advertise cacheable directives");
    expect(verdict.message(true)).toBe("Expected response not to advertise cacheable directives");
    const missing = checkBeCacheable(response(200));
    expect(missing.actual).toBe("<missing>");
    expect(missing.message(false)).toBe("Expected Cache-Control header to be present");
  });
});

describe("checkHaveCorrelationId", () => {
  it("needs the header (x-correlation-id unless named) to be present and not blank", () => {
    expect(checkHaveCorrelationId(response(200, { "x-correlation-id": "abc" })).pass).toBe(true);
    expect(checkHaveCorrelationId(response(200, { "x-correlation-id": "  " })).pass).toBe(false);
    expect(checkHaveCorrelationId(response(200)).pass).toBe(false);
    expect(checkHaveCorrelationId(response(200, { "x-request-id": "r1" }), "X-Request-Id").pass).toBe(true);
  });

  it("shows the header's value and says which header was meant", () => {
    const verdict = checkHaveCorrelationId(response(200), "x-request-id");
    expect(verdict.actual).toBe("<missing>");
    expect(verdict.expected).toBe("x-request-id");
    expect(verdict.message(false)).toBe("Expected header x-request-id to be present");
    expect(verdict.message(true)).toBe("Expected header x-request-id to be missing or empty");
  });
});

describe("httpChecks", () => {
  it("is the four checks by matcher name", () => {
    expect(Object.keys(httpChecks)).toEqual(["toHaveStatus", "toHaveHeader", "toBeCacheable", "toHaveCorrelationId"]);
    expect(Object.isFrozen(httpChecks)).toBe(true);
  });
});

/**
 * The cases the retired `ensureHttp` chain covered, now on the checks it ran: a fetch `Response` (its `Headers` read as
 * headers), and a plain object shaped like an `HTTPResponse`. Nothing these cases asserted is lost with the chain.
 */
describe("the checks over a fetch Response and an HTTPResponse-shaped object", () => {
  it("matches an exact status and a class of statuses", () => {
    expect(checkHaveStatus(new Response(null, { status: 204, headers: { "x-correlation-id": "abc" } }), 204).pass).toBe(true);
    expect(checkHaveStatus(new Response(null, { status: 201 }), "2xx").pass).toBe(true);
    expect(checkHaveStatus(new Response(null, { status: 500 }), 200).pass).toBe(false);
  });

  it("checks a header's presence, and its value against a string or a RegExp", () => {
    const json = () => new Response(null, { status: 200, headers: { "content-type": "application/json" } });
    expect(checkHaveHeader(json(), "content-type").pass).toBe(true);
    expect(checkHaveHeader(json(), "Content-Type", /json/).pass).toBe(true);
    expect(checkHaveHeader(new Response(null, { status: 200, headers: { "content-type": "text/plain" } }), "content-type", "application/json").pass).toBe(false);
    expect(checkHaveHeader(new Response(null, { status: 200 }), "x-deprecated").pass).toBe(false);
  });

  it("reads Cache-Control from an HTTPResponse-shaped object, with its directives", () => {
    const cacheable = { status: 200, statusText: "OK", data: { ok: true }, headers: { "cache-control": "public, max-age=60, immutable" } };
    expect(checkBeCacheable(cacheable, { maxAge: 60, cacheability: "public", immutable: true }).pass).toBe(true);
    expect(checkBeCacheable({ status: 200, headers: { "cache-control": "public, max-age=120" } }, { maxAge: 120 }).pass).toBe(true);
    expect(checkBeCacheable({ status: 200, headers: { "cache-control": "no-store" } }).pass).toBe(false);
  });

  it("finds a correlation id in a fetch Response", () => {
    expect(checkHaveCorrelationId(new Response(null, { status: 200, headers: { "x-correlation-id": "corr-123" } })).pass).toBe(true);
    expect(checkHaveCorrelationId({ status: 200, headers: {} }).pass).toBe(false);
  });
});
