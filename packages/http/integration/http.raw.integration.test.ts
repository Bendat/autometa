/**
 * `.raw(...)` against the real `fetch` and the real `axios`, on a local server: what a server receives is what `.raw`
 * promises, on every transport. The unit specs use a fake `fetch` and can only see the options it was given, not what a
 * transport adds on the way out: native `fetch` gives a string body `Content-Type: text/plain;charset=UTF-8`, and axios
 * gives a string body `application/x-www-form-urlencoded`.
 */
import axios from "axios";
import { afterEach, describe, expect, it } from "vitest";

import { createAxiosTransport } from "../src/__test__/recipes/axios-transport";
import { HTTP } from "../src/http";
import { sendJson, startLocalServer, type LocalServer } from "./support/local-server";

let server: LocalServer | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
});

const transports = {
  fetch: () => undefined,
  axios: () => createAxiosTransport(axios),
} as const;

async function echoing(kind: keyof typeof transports) {
  const local = await startLocalServer((_, res) => sendJson(res, 200, {}));
  server = local;
  const received = () => {
    const last = local.requests[local.requests.length - 1];
    if (!last) {
      throw new Error("the server received no request");
    }
    return last;
  };
  const transport = transports[kind]();
  return { http: (transport ? HTTP.create({ transport }) : HTTP.create()).url(local.url), received };
}

describe.each(Object.keys(transports) as Array<keyof typeof transports>)(".raw(...) over the real %s", (kind) => {
  it("sends a string with no content-type header at all", async () => {
    const { http, received } = await echoing(kind);
    await http.route("raw").raw("abc").post();
    expect(received().body).toBe("abc");
    expect(received().headers["content-type"]).toBeUndefined();
  });

  it("sends a malformed JSON string byte for byte, with no content type", async () => {
    const { http, received } = await echoing(kind);
    await http.route("raw").raw('{"batchSize":').post();
    expect(received().body).toBe('{"batchSize":');
    expect(received().headers["content-type"]).toBeUndefined();
  });

  it("encodes text as UTF-8", async () => {
    const { http, received } = await echoing(kind);
    await http.route("raw").raw("héllo ☕").post();
    expect(received().body).toBe("héllo ☕");
    expect(received().headers["content-length"]).toBe(String(Buffer.byteLength("héllo ☕")));
  });

  it("sends bytes with no content-type header", async () => {
    const { http, received } = await echoing(kind);
    await http.route("raw").raw(new Uint8Array([0x61, 0x62, 0x63])).put();
    expect(received().body).toBe("abc");
    expect(received().headers["content-type"]).toBeUndefined();
  });

  it("sends exactly the bytes of a view, not the whole buffer under it", async () => {
    const { http, received } = await echoing(kind);
    const whole = new Uint8Array([0x78, 0x61, 0x62, 0x63, 0x79]); // "xabcy"
    await http.route("raw").raw(whole.subarray(1, 4)).post();
    expect(received().body).toBe("abc");
    expect(received().headers["content-length"]).toBe("3");
  });

  it("sends the content type that was set explicitly, and only that one", async () => {
    const { http, received } = await echoing(kind);
    await http.route("raw").header("content-type", "application/json").raw('{"batchSize":').post();
    expect(received().body).toBe('{"batchSize":');
    expect(received().headers["content-type"]).toBe("application/json");

    await http.route("raw").header("Content-Type", "text/csv").raw("a,b\n1,2\n").post();
    expect(received().headers["content-type"]).toBe("text/csv");
  });

  it("sends an empty string as an empty body, with no content type", async () => {
    const { http, received } = await echoing(kind);
    await http.route("raw").raw("").post();
    expect(received().body).toBe("");
    expect(received().headers["content-type"]).toBeUndefined();
  });

  it("leaves .data(...) as it was: JSON, with a content type", async () => {
    const { http, received } = await echoing(kind);
    await http.route("raw").data({ a: 1 }).post();
    expect(received().body).toBe('{"a":1}');
    expect(received().headers["content-type"]).toBe("application/json");
  });

  it("sends what came last when .raw and .data are both on the chain", async () => {
    const { http, received } = await echoing(kind);
    await http.route("raw").raw("abc").data({ a: 1 }).post();
    expect(received().body).toBe('{"a":1}');
    expect(received().headers["content-type"]).toBe("application/json");
    await http.route("raw").data({ a: 1 }).raw("abc").post();
    expect(received().body).toBe("abc");
    expect(received().headers["content-type"]).toBeUndefined();
  });
});
