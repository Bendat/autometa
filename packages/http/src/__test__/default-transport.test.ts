import { afterEach, describe, expect, it } from "vitest";

import { installDefaultTransport } from "../default-transport";
import { HTTP } from "../http";
import type { HTTPTransport } from "../transport";

/** A transport that answers every request itself, saying which it was. */
const answering = (name: string): HTTPTransport => ({
  send: async () => ({ status: 200, statusText: "OK", headers: { "content-type": "application/json" }, data: JSON.stringify({ via: name }) as never }),
});

describe("the default transport (D-213)", () => {
  let restore: (() => void) | undefined;
  afterEach(() => restore?.());

  it("is what a client created without a transport sends with, while it is installed", async () => {
    restore = installDefaultTransport(() => answering("installed"));
    const response = await HTTP.create().url("http://127.0.0.1:4000").route("menu").get<{ via: string }>();
    expect(response.data.via).toBe("installed");
  });

  it("never replaces a transport a client was given", async () => {
    restore = installDefaultTransport(() => answering("installed"));
    const response = await HTTP.create({ transport: answering("own") }).url("http://127.0.0.1:4000").route("menu").get<{ via: string }>();
    expect(response.data.via).toBe("own");
  });

  it("puts back the one before when restored, and fetch when there was none", async () => {
    const outer = installDefaultTransport(() => answering("outer"));
    const inner = installDefaultTransport(() => answering("inner"));
    inner();
    const response = await HTTP.create().url("http://127.0.0.1:4000").route("menu").get<{ via: string }>();
    expect(response.data.via).toBe("outer");
    outer();
    // With nothing installed the client uses fetch, which refuses a request with no origin to send to.
    await expect(HTTP.create().route("menu").get()).rejects.toThrow();
  });
});
