import { describe, expect, it } from "vitest";
import { HTTPBuilderError } from "../builder-errors";
import { HTTP } from "../http";
import type { HTTPRequest } from "../http-request";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

/** A client whose transport counts what it is asked to send. */
function counting() {
  const sent: Array<{ streamed: unknown }> = [];
  const transport: HTTPTransport = {
    async send<TRequest, TResponse>(
      _request: HTTPRequest<TRequest>,
      options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      sent.push({ streamed: options["streamResponse"] });
      return { status: 200 as StatusCode, statusText: "OK", headers: { "content-type": "application/json" }, data: '{"name":"Maya"}' as unknown as TResponse };
    },
  };
  return { http: HTTP.create({ transport }).url("https://example.test"), sent };
}

const named = {
  "~standard": {
    version: 1 as const,
    vendor: "test",
    validate: (value: unknown) => ({ value: value as { name: string } }),
  },
};

describe(".returns({ ... }) and a streamed body (AM4109)", () => {
  it("refuses .returns({ ... }) then .asStream(), before anything is sent", async () => {
    const { http, sent } = counting();
    const request = http.route("v1", "people").returns({ 200: named }).asStream();
    const error = await request.get().catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(HTTPBuilderError);
    expect((error as HTTPBuilderError).code).toBe("AM4109");
    expect((error as Error).message).toMatch(/AM4109.*\.returns\(\{ \.\.\. \}\) validates a body, and a streamed body is not read/);
    expect(sent).toHaveLength(0);
  });

  it("refuses .asStream() then .returns({ ... }), before anything is sent", async () => {
    const { http, sent } = counting();
    // the compiler refuses this order too; the cast is what a caller without types (or `as any`) would do
    const request = (http.asStream() as unknown as HTTP).returns({ 200: named });
    await expect(request.get()).rejects.toThrow(/AM4109/);
    expect(sent).toHaveLength(0);
  });

  it("refuses .streamResponse(true) and the stream() verb the same way", async () => {
    const { http, sent } = counting();
    await expect(http.returns({ 200: named }).streamResponse(true).get()).rejects.toThrow(/AM4109/);
    await expect(http.returns({ 200: named }).stream()).rejects.toThrow(/AM4109/);
    await expect(http.sharedStreamResponse(true).returns({ 200: named }).get()).rejects.toThrow(/AM4109/);
    expect(sent).toHaveLength(0);
  });

  it("still streams with .asStream() alone, and with the cast .returns<T>()", async () => {
    const { http, sent } = counting();
    const res = await http.asStream().get();
    expect(res.data).toBe('{"name":"Maya"}');
    const cast = await http.asStream().returns<string>().get();
    expect(cast.data).toBe('{"name":"Maya"}');
    expect(sent).toEqual([{ streamed: true }, { streamed: true }]);
  });

  it("validates again when streaming is turned off", async () => {
    const { http, sent } = counting();
    const res = await http.returns({ 200: named }).streamResponse(false).get();
    expect(res.data).toEqual({ name: "Maya" });
    expect(sent).toHaveLength(1);
  });

  it("does not refuse the legacy .schema(...) with a stream (only .returns does)", async () => {
    const { http } = counting();
    await expect(http.schema(named, 200).asStream().get()).resolves.toBeDefined();
  });
});
