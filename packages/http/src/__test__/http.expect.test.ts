import { sharedState } from "@autometa/errors";
import { clearSecrets, registerSecrets } from "@autometa/env";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HTTPBuilderError } from "../builder-errors";
import { HTTP, HTTPError, HTTPStatusError } from "../http";
import type { HTTPRequest } from "../http-request";
import { httpClient } from "../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

function answering(status: number, statusText = "", data: unknown = { ok: true }) {
  const transport: HTTPTransport = {
    async send<TRequest, TResponse>(
      _request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      return { status: status as StatusCode, statusText, headers: {}, data: data as TResponse };
    },
  };
  return HTTP.create({ transport, baseUrl: "https://example.test" });
}

function caught(run: () => unknown): Error | undefined {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  return undefined;
}

describe("res.expect(...): a hard precondition on the status (D-28 item 3)", () => {
  it("returns the response itself when the status is the one expected", async () => {
    const res = await answering(202).route("v1", "jobs").post();
    expect(res.expect(202)).toBe(res);
  });

  it("takes a status class", async () => {
    const ok = await answering(201).get();
    expect(ok.expect("2xx")).toBe(ok);
    expect(caught(() => ok.expect("4xx"))).toBeInstanceOf(HTTPStatusError);
  });

  it("takes a name, in any casing or spelling", async () => {
    const created = await answering(201).get();
    for (const name of ["Created", "created", "CREATED"]) {
      expect(created.expect(name)).toBe(created);
    }
    const missing = await answering(404).get();
    for (const name of ["Not Found", "not found", "NOT_FOUND", "notfound"]) {
      expect(missing.expect(name)).toBe(missing);
    }
    expect(caught(() => missing.expect("Created"))).toBeInstanceOf(HTTPStatusError);
  });

  it("takes a comparison", async () => {
    const res = await answering(404).get();
    expect(res.expect("<500")).toBe(res);
    expect(res.expect("<=404")).toBe(res);
    expect(res.expect(">=400")).toBe(res);
    expect(res.expect(">399")).toBe(res);
    expect(caught(() => res.expect("<400"))).toBeInstanceOf(HTTPStatusError);
    expect(caught(() => res.expect(">404"))).toBeInstanceOf(HTTPStatusError);
    const failing = await answering(503).get();
    expect(caught(() => failing.expect("<500"))).toBeInstanceOf(HTTPStatusError);
  });

  it("takes a list, any of which will do", async () => {
    const res = await answering(204).delete();
    expect(res.expect([200, 204])).toBe(res);
    expect(res.expect([200, "3xx", "No Content"])).toBe(res);
    expect(caught(() => res.expect([200, 201]))).toBeInstanceOf(HTTPStatusError);
  });

  it("throws an HTTPStatusError that says the method, the URL, the status and what was expected, with no code (a failure)", async () => {
    const res = await answering(404, "Not Found").route("v1", "jobs", "j_1").get();
    const error = caught(() => res.expect(200)) as HTTPStatusError;
    expect(error).toBeInstanceOf(HTTPStatusError);
    expect(error).toBeInstanceOf(HTTPError);
    expect(error).not.toHaveProperty("code");
    expect(error.message).toBe("GET https://example.test/v1/jobs/j_1 responded 404 (Not Found); expected 200.");
    expect(error.status).toBe(404);
    expect(error.expected).toBe("200");
    expect(error.name).toBe("HTTPStatusError");
  });

  it("attaches the request and the response for the failure output", async () => {
    const res = await answering(500, "", { detail: "boom" }).route("v1", "jobs").post();
    const error = caught(() => res.expect("2xx")) as HTTPStatusError;
    expect(error.request.method).toBe("POST");
    expect(error.response?.status).toBe(500);
    expect(error.response?.data).toEqual({ detail: "boom" });
    expect(error.message).toContain("expected 2xx");
  });

  it("writes a name, a comparison and a list as they were written", async () => {
    const res = await answering(404).get();
    expect((caught(() => res.expect("Created")) as HTTPStatusError).message).toMatch(/expected 201 \(Created\)\.$/);
    expect((caught(() => res.expect("<400")) as HTTPStatusError).message).toMatch(/expected <400\.$/);
    expect((caught(() => res.expect([200, "3xx"])) as HTTPStatusError).message).toMatch(/expected 200 or 3xx\.$/);
  });

  it("fails an expectation that is not one, with AM4104, and suggests a name", async () => {
    const res = await answering(200).get();
    expect(caught(() => res.expect("Creatd"))).toBeInstanceOf(HTTPBuilderError);
    expect(caught(() => res.expect("Creatd"))?.message).toMatch(/AM4104.*"Creatd".*Did you mean "Created"/);
    expect(caught(() => res.expect("6xx"))?.message).toMatch(/AM4104/);
    expect(caught(() => res.expect(99 as never))?.message).toMatch(/AM4104.*99/);
    expect(caught(() => res.expect("<abc"))?.message).toMatch(/AM4104/);
    expect(caught(() => res.expect([] as never))?.message).toMatch(/AM4104.*empty/);
  });

  it("is hard: it throws at once, and a later line does not run", async () => {
    const res = await answering(404).get();
    let reached = false;
    expect(() => {
      res.expect(200);
      reached = true;
    }).toThrow(HTTPStatusError);
    expect(reached).toBe(false);
  });

  it("works on the response a typed request resolves with", async () => {
    const res = await answering(200, "", { jobId: "j" }).returns<{ jobId: string }>().get();
    expect(res.expect(200).data.jobId).toBe("j");
  });
});

describe("what the error shows of a secret", () => {
  const SECRET = "synthetic-secret-token-123";
  const redactor = sharedState<unknown>("@autometa/http/value-redactor", 1, "@autometa/http");

  beforeEach(() => {
    registerSecrets({ TOKEN: SECRET });
    httpClient().factory({ cleanup: { add: () => undefined } } as never);
  });
  afterEach(() => {
    clearSecrets();
    redactor.clear();
  });

  it("masks a secret in the URL, in the message and in the request it holds", async () => {
    const res = await answering(401).route("orgs", SECRET, "jobs").params({ key: SECRET }).get();
    const error = caught(() => res.expect(200)) as HTTPStatusError;
    expect(error.message).not.toContain(SECRET);
    expect(decodeURIComponent(error.message)).toContain("‹TOKEN›");
    expect(JSON.stringify(error.request)).not.toContain(SECRET);
  });
});
