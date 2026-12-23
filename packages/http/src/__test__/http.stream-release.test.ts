import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";

import { HTTPPollTimeoutError, HTTPServerError } from "../errors";
import { createFetchTransport } from "../fetch-transport";
import { HTTP } from "../http";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { StatusCode } from "../types";

/** A body that says whether it was let go of. */
const body = (cancel: () => Promise<void> | void = () => undefined) => {
  const seen = { cancelled: false };
  const stream = new ReadableStream({
    cancel() {
      seen.cancelled = true;
      return cancel();
    },
  });
  return { stream, seen };
};

/** Answers each call with the next status and body. */
const answering = (...answers: [status: number, data: unknown][]): HTTPTransport => {
  let at = 0;
  return {
    async send<_TRequest, TResponse>(): Promise<HTTPTransportResponse<TResponse>> {
      const [status, data] = answers[Math.min(at++, answers.length - 1)] as [number, unknown];
      return { status: status as StatusCode, statusText: "Answer", headers: {}, data: data as TResponse };
    },
  };
};

const client = (transport: HTTPTransport) => HTTP.create({ baseUrl: "https://cafe.test", transport }).asStream();

const boom = () => {
  throw new Error("boom");
};

describe("a streamed body the client throws on", () => {
  it("is cancelled when a server error is thrown", async () => {
    const { stream, seen } = body();

    await expect(client(answering([500, stream])).throwOnServerError(true).get()).rejects.toBeInstanceOf(HTTPServerError);

    expect(seen.cancelled).toBe(true);
  });

  it("is destroyed when it is a Node stream", async () => {
    const stream = new Readable({ read: () => undefined });

    await expect(client(answering([500, stream])).throwOnServerError(true).get()).rejects.toBeInstanceOf(HTTPServerError);

    expect(stream.destroyed).toBe(true);
  });

  it.each<[string, (transport: HTTPTransport) => Promise<unknown>]>([
    ["an onReceive hook", (transport) => client(transport).onReceive("refuse", boom).get()],
    ["an onResponse plugin", (transport) => client(transport).use({ name: "refuse", onResponse: boom }).get()],
    ["an onSettled plugin", (transport) => client(transport).use({ name: "refuse", onSettled: boom }).get()],
  ])("is cancelled when %s throws", async (_, run) => {
    const { stream, seen } = body();

    await expect(run(answering([200, stream]))).rejects.toThrow();

    expect(seen.cancelled).toBe(true);
  });

  it("can still be read by a plugin as the call ends", async () => {
    const { stream, seen } = body();
    let openInPlugin: boolean | undefined;

    await expect(
      client(answering([500, stream]))
        .throwOnServerError(true)
        .use({ name: "look", onError: () => void (openInPlugin = !seen.cancelled), onSettled: () => void (openInPlugin &&= !seen.cancelled) })
        .get()
    ).rejects.toBeInstanceOf(HTTPServerError);

    expect(openInPlugin).toBe(true);
    expect(seen.cancelled).toBe(true);
  });

  it("is cancelled before the call is tried again, and the body of the answer is left open", async () => {
    const first = body();
    const second = body();

    const response = await client(answering([500, first.stream], [200, second.stream]))
      .throwOnServerError(true)
      .retry({ attempts: 1, delay: 0 })
      .get();

    expect(first.seen.cancelled).toBe(true);
    expect(second.seen.cancelled).toBe(false);
    expect(response.data).toBe(second.stream);
  });

  it("is cancelled when a poll times out", async () => {
    const { stream, seen } = body();

    await expect(client(answering([200, stream])).poll({ until: () => false, attempts: 1, interval: 0 })).rejects.toBeInstanceOf(
      HTTPPollTimeoutError
    );

    expect(seen.cancelled).toBe(true);
  });

  it("does not replace the error when it cannot be cancelled", async () => {
    const { stream } = body(() => Promise.reject(new Error("already gone")));
    const locked = body().stream;
    locked.getReader();

    await expect(client(answering([500, stream])).throwOnServerError(true).get()).rejects.toBeInstanceOf(HTTPServerError);
    await expect(client(answering([500, locked])).throwOnServerError(true).get()).rejects.toBeInstanceOf(HTTPServerError);
  });

  it("is left open on a response the call returned, also when a later check fails", async () => {
    const { stream, seen } = body();

    const response = await client(answering([404, stream])).get();
    expect(() => response.expect(200)).toThrow();

    expect(seen.cancelled).toBe(false);
  });

  it("is cancelled when the fetch transport gives up on redirects", async () => {
    const hops: ReturnType<typeof body>[] = [];
    const transport = createFetchTransport(async () => {
      const hop = body();
      hops.push(hop);
      return {
        status: 302,
        statusText: "Found",
        headers: { forEach: (each: (value: string, name: string) => void) => each("/again", "location") },
        body: hop.stream,
      };
    });

    await expect(client(transport).get()).rejects.toThrow();

    expect(hops.map((hop) => hop.seen.cancelled)).toEqual(hops.map(() => true));
  });
});
