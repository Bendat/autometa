import { afterEach, describe, expect, it, vi } from "vitest";
import { HTTP } from "../http";
import type { HTTPRequest } from "../http-request";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, HTTPRetryOptions, StatusCode } from "../types";

function failingTransport(failures: number): HTTPTransport {
  let calls = 0;
  return {
    async send<TRequest, TResponse>(
      _request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      calls += 1;
      if (calls <= failures) {
        throw new Error("fail");
      }
      return {
        status: 200 as StatusCode,
        statusText: "OK",
        headers: {},
        data: {} as TResponse,
      };
    },
  };
}

async function collectDelays(failures: number, policy: HTTPRetryOptions): Promise<number[]> {
  const delays: number[] = [];
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
    delays.push(ms ?? 0);
    fn();
    return 0 as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout);

  await HTTP.create({ transport: failingTransport(failures) })
    .url("https://example.com")
    .retry(policy)
    .get();
  return delays;
}

describe("HTTP retry backoff", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("defaults to linear growth (unchanged behaviour)", async () => {
    expect(await collectDelays(3, { attempts: 3, delay: 50 })).toEqual([50, 100, 150]);
    expect(await collectDelays(2, { attempts: 2 })).toEqual([100, 200]);
  });

  it("supports a fixed interval", async () => {
    expect(await collectDelays(3, { attempts: 3, delay: 50, backoff: "fixed" })).toEqual([
      50, 50, 50,
    ]);
    expect(await collectDelays(2, { attempts: 2, backoff: "fixed" })).toEqual([100, 100]);
  });

  it("supports exponential growth", async () => {
    expect(await collectDelays(3, { attempts: 3, delay: 50, backoff: "exponential" })).toEqual([
      50, 100, 200,
    ]);
  });

  it("explicit linear matches the default", async () => {
    expect(await collectDelays(2, { attempts: 2, delay: 20, backoff: "linear" })).toEqual([20, 40]);
  });

  it("ignores backoff when delay is a function", async () => {
    expect(
      await collectDelays(2, { attempts: 2, delay: (attempt) => attempt * 7, backoff: "exponential" })
    ).toEqual([7, 14]);
  });
});
