import { describe, expect, it } from "vitest";
import { HTTPBuilderError } from "../builder-errors";
import { createFetchTransport, type FetchRequestOptions } from "../fetch-transport";
import { HTTP } from "../http";

/** A client on the real fetch transport with a fake `fetch`, which keeps what it was asked to send. */
function sending() {
  const calls: Array<{ url: string; init: FetchRequestOptions }> = [];
  const transport = createFetchTransport(async (url, init) => {
    calls.push({ url, init: init ?? {} });
    return { status: 200, statusText: "OK", headers: { forEach: () => undefined }, text: async () => "{}" };
  });
  return { http: HTTP.create({ transport, baseUrl: "https://example.test" }), calls };
}

/** What was sent as a body, as text: a raw string goes out as its UTF-8 bytes (so fetch adds no content type). */
function text(body: unknown): unknown {
  return body instanceof Uint8Array ? new TextDecoder().decode(body) : body;
}

function caught(run: () => unknown): Error | undefined {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  return undefined;
}

describe(".raw(...): send exactly these bytes (HC5)", () => {
  it("sends a malformed JSON string verbatim, with no content type of its own", async () => {
    const { http, calls } = sending();
    await http.route("v1", "jobs").raw('{"batchSize":').post();
    expect(calls[0]?.init.body).toBeInstanceOf(Uint8Array);
    expect(text(calls[0]?.init.body)).toBe('{"batchSize":');
    const names = Object.keys(calls[0]?.init.headers ?? {}).map((name) => name.toLowerCase());
    expect(names).not.toContain("content-type");
  });

  it("sends bytes as they are", async () => {
    const { http, calls } = sending();
    const bytes = new Uint8Array([0xff, 0xfe, 0x00, 0x7b]);
    await http.raw(bytes).post();
    expect(calls[0]?.init.body).toBe(bytes);
    await http.raw(Buffer.from("héllo", "latin1")).post();
    expect(Buffer.isBuffer(calls[1]?.init.body)).toBe(true);
    const buffer = new ArrayBuffer(4);
    await http.raw(buffer).post();
    expect(calls[2]?.init.body).toBe(buffer);
  });

  it("lets a header say what the bytes are, and an explicit header always wins", async () => {
    const { http, calls } = sending();
    await http.header("content-type", "text/plain").raw('{"ok":true}').post();
    expect(calls[0]?.init.headers).toMatchObject({ "content-type": "text/plain" });
    expect(text(calls[0]?.init.body)).toBe('{"ok":true}');
  });

  it("sends an empty string as an empty body", async () => {
    const { http, calls } = sending();
    await http.raw("").post();
    expect(text(calls[0]?.init.body)).toBe("");
  });

  it(".data(...) still sends JSON, so the two differ only in what they do to the body", async () => {
    const { http, calls } = sending();
    await http.data({ batchSize: 1 }).post();
    expect(calls[0]?.init.body).toBe('{"batchSize":1}');
    expect(calls[0]?.init.headers).toMatchObject({ "content-type": "application/json" });
  });

  it("is nothing locked in: the same prefix can send .data, then .raw, then .data again", async () => {
    const { http, calls } = sending();
    const prefix = http.route("v1", "jobs");
    await prefix.data({ a: 1 }).post();
    await prefix.raw("not json").post();
    await prefix.raw("not json").data({ b: 2 }).post();
    expect(calls.map((call) => text(call.init.body))).toEqual(['{"a":1}', "not json", '{"b":2}']);
  });

  it("does not change the client it was called on", async () => {
    const { http, calls } = sending();
    http.raw("x");
    await http.get();
    expect(calls[0]?.init.body).toBeUndefined();
  });

  it("refuses a value that is not text or bytes, with AM4106 and the way to send JSON", () => {
    const { http } = sending();
    const error = caught(() => http.raw({ a: 1 } as never));
    expect(error).toBeInstanceOf(HTTPBuilderError);
    expect(error?.message).toMatch(/AM4106.*\.data\(/);
    expect(caught(() => http.raw(undefined as never))?.message).toMatch(/AM4106/);
    expect(caught(() => http.raw(42 as never))?.message).toMatch(/AM4106/);
  });
});
