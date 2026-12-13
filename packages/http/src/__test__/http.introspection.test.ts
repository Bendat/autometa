import { sharedState } from "@autometa/errors";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HTTP } from "../http";
import type { HTTPTransport } from "../transport";

const introspection = sharedState<unknown>("@autometa/project/introspection", 1, "@autometa/http");

describe("HTTP during introspection", () => {
  afterEach(() => {
    introspection.clear();
  });

  const transport = (): { transport: HTTPTransport; send: ReturnType<typeof vi.fn> } => {
    const send = vi.fn(async () => ({ status: 200, statusText: "OK", headers: {}, data: undefined }));
    return { transport: { send } as unknown as HTTPTransport, send };
  };

  it("refuses to send while a project is loading in introspection mode, and tells the loader", async () => {
    const onGuard = vi.fn();
    introspection.set({ onGuard });
    const { transport: fake, send } = transport();

    // Thrown from the call itself, not a rejected promise, so `void http.get()` in an imported file is seen.
    expect(() => HTTP.create({ transport: fake }).url("https://example.com").get()).toThrow(
      expect.objectContaining({
        code: "AM1108",
        message: expect.stringContaining("Sending an HTTP GET request needs a running scenario"),
      })
    );
    expect(send).not.toHaveBeenCalled();
    expect(onGuard).toHaveBeenCalledWith("Sending an HTTP GET request", expect.any(String), expect.objectContaining({ code: "AM1108" }));
  });

  it("refuses a transformed request from the call too, not as a rejected promise", () => {
    introspection.set({ onGuard: vi.fn() });
    const { transport: fake, send } = transport();
    const client = HTTP.create({ transport: fake }).url("https://example.com").transform((response) => response.data);

    for (const method of ["get", "post", "put", "patch", "delete", "head", "options", "trace", "connect", "stream"] as const) {
      expect(() => client[method](), method).toThrow(expect.objectContaining({ code: "AM1108" }));
    }
    expect(() => client.fetchWith("get")).toThrow(expect.objectContaining({ code: "AM1108" }));
    expect(send).not.toHaveBeenCalled();
  });

  it("sends as usual when nothing is introspecting", async () => {
    const { transport: fake, send } = transport();

    await HTTP.create({ transport: fake }).url("https://example.com").get();

    expect(send).toHaveBeenCalledTimes(1);
  });
});
