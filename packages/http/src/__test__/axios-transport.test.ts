import { HTTP } from "../http";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { createAxiosTransport } from "./recipes/axios-transport";
import { HTTPRequest, HTTPRequestBuilder } from "../http-request";

describe("createAxiosTransport", () => {
  it("throws if axios instance is invalid", () => {
    // @ts-expect-error Testing invalid input
    expect(() => createAxiosTransport(undefined)).toThrow("Axios transport requires an axios-like client instance");
    // @ts-expect-error Testing invalid input
    expect(() => createAxiosTransport({})).toThrow("Axios transport requires an axios-like client instance");
  });

  it("creates transport with valid axios instance", () => {
    const mockAxios = { request: vi.fn() };
    const transport = createAxiosTransport(mockAxios);
    expect(transport).toBeDefined();
  });
});

describe("AxiosTransport.send", () => {
  const mockAxios = { request: vi.fn() };
  const transport = createAxiosTransport(mockAxios);

  beforeEach(() => {
    vi.clearAllMocks();
    mockAxios.request.mockResolvedValue({
      status: 200,
      statusText: "OK",
      data: {},
      headers: {},
    });
  });

  it("calls axios.request with correct config", async () => {
    const request = new HTTPRequest({ baseUrl: "https://example.com", method: "GET" });
    await transport.send(request, {});
    
    expect(mockAxios.request).toHaveBeenCalledWith(expect.objectContaining({
      url: "https://example.com/",
      method: "GET",
      validateStatus: expect.any(Function),
    }));
  });

  it("merges headers", async () => {
    const request = new HTTPRequest({ baseUrl: "https://example.com", method: "GET" });
    request.headers = { "X-Base": "1" };
    
    await transport.send(request, { headers: { "X-Extra": "2" } });
    
    expect(mockAxios.request).toHaveBeenCalledWith(expect.objectContaining({
      headers: expect.objectContaining({
        "X-Base": "1",
        "X-Extra": "2",
      }),
    }));
  });

  it("asks axios for the body as bytes, so the client decodes it by its content type (D-163)", async () => {
    const request = new HTTPRequest({ baseUrl: "https://example.com", method: "GET" });

    await transport.send(request, {});

    expect(mockAxios.request).toHaveBeenCalledWith(expect.objectContaining({ responseType: "arraybuffer" }));
  });

  it("handles streaming response config", async () => {
    const request = new HTTPRequest({ baseUrl: "https://example.com", method: "GET" });
    
    await transport.send(request, { streamResponse: true });
    
    expect(mockAxios.request).toHaveBeenCalledWith(expect.objectContaining({
      responseType: "stream",
    }));
  });

  it("preserves existing responseType if not streaming", async () => {
    const request = new HTTPRequest({ baseUrl: "https://example.com", method: "GET" });
    
    await transport.send(request, { responseType: "blob" });
    
    expect(mockAxios.request).toHaveBeenCalledWith(expect.objectContaining({
      responseType: "blob",
    }));
  });

  it("returns normalized response", async () => {
    mockAxios.request.mockResolvedValue({
      status: 201,
      statusText: "Created",
      data: { id: 1 },
      headers: { "location": "/1" },
    });

    const request = new HTTPRequest({ baseUrl: "https://example.com", method: "POST" });
    const response = await transport.send(request, {});
    
    expect(response).toEqual({
      status: 201,
      statusText: "Created",
      data: { id: 1 },
      headers: { "location": "/1" },
    });
  });

  it("does not pass params separately when fullUrl already contains query string", async () => {
    const request = HTTPRequestBuilder.create()
      .method("GET")
      .url("https://example.com")
      .route("items")
      .param("tags", ["x", "y"] as ParamValue)
      .build();

    await transport.send(request, {});

    const config = mockAxios.request.mock.calls[0]?.[0] as { url?: string; params?: unknown } | undefined;
    expect(config?.url).toContain("tags=x");
    expect(config?.url).toContain("tags=y");
    expect(config?.params).toBeUndefined();
  });

  it("uses default validateStatus that always returns true", async () => {
    const request = new HTTPRequest({ baseUrl: "https://example.com", method: "GET" });
    await transport.send(request, {});
    
    const config = mockAxios.request.mock.calls[0][0];
    expect(config.validateStatus(500)).toBe(true);
    expect(config.validateStatus(200)).toBe(true);
  });

  it("removes header if override is null/undefined", async () => {
    const request = new HTTPRequest({ baseUrl: "https://example.com", method: "GET" });
    request.headers = { "X-Keep": "1", "X-Remove": "2" };
    
    await transport.send(request, { headers: { "X-Remove": null } });
    
    expect(mockAxios.request).toHaveBeenCalledWith(expect.objectContaining({
      headers: expect.objectContaining({
        "X-Keep": "1",
      }),
    }));
    const headers = mockAxios.request.mock.calls[0][0].headers;
    expect(headers).not.toHaveProperty("X-Remove");
  });

  it("ignores null/undefined in base headers", async () => {
    const request = new HTTPRequest({ baseUrl: "https://example.com", method: "GET" });
    request.headers = { "X-Null": null, "X-Valid": "1" } as unknown as Record<string, string>;
    
    await transport.send(request, { headers: {} });
    
    const headers = mockAxios.request.mock.calls[0][0].headers;
    expect(headers).toHaveProperty("X-Valid", "1");
    expect(headers).not.toHaveProperty("X-Null");
  });

  it("handles missing response headers", async () => {
    mockAxios.request.mockResolvedValue({
      status: 200,
      statusText: "OK",
      data: {},
      headers: undefined,
    });

    const request = new HTTPRequest({ baseUrl: "https://example.com", method: "GET" });
    const response = await transport.send(request, {});
    
    expect(response.headers).toEqual({});
  });

  it("should merge headers correctly handling null/undefined", async () => {
    const axios = {
      request: vi.fn().mockResolvedValue({
        status: 200,
        statusText: "OK",
        headers: {},
        data: {},
      }),
    };

    const transport = createAxiosTransport(axios);
    const request = HTTPRequestBuilder.create()
      .method("GET")
      .url("http://example.com")
      .header("x-base", "base")
      .header("x-remove", "remove")
      .build();

    await transport.send(request, {
      headers: {
        "x-override": "override",
        "x-remove": null, // Should remove the header
        "x-ignore": undefined, // Should be ignored
      },
    });

    expect(axios.request).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: {
          "x-base": "base",
          "x-override": "override",
        },
      })
    );
  });

  it("should handle streamResponse option", async () => {
    const axios = {
      request: vi.fn().mockResolvedValue({
        status: 200,
        statusText: "OK",
        headers: {},
        data: {},
      }),
    };

    const transport = createAxiosTransport(axios);
    const request = HTTPRequestBuilder.create()
      .method("GET")
      .url("http://example.com")
      .build();

    await transport.send(request, {
      streamResponse: true,
    });

    expect(axios.request).toHaveBeenCalledWith(
      expect.objectContaining({
        responseType: "stream",
      })
    );
  });

  it("should preserve existing responseType if streamResponse is true", async () => {
    const axios = {
      request: vi.fn().mockResolvedValue({
        status: 200,
        statusText: "OK",
        headers: {},
        data: {},
      }),
    };

    const transport = createAxiosTransport(axios);
    const request = HTTPRequestBuilder.create()
      .method("GET")
      .url("http://example.com")
      .build();

    await transport.send(request, {
      streamResponse: true,
      responseType: "blob",
    });

    expect(axios.request).toHaveBeenCalledWith(
      expect.objectContaining({
        responseType: "blob",
      })
    );
  });
});

describe("createAxiosTransport headers", () => {
  const sentWith = async (perCall: Record<string, string | null>) => {
    const seen: Array<Record<string, unknown> | undefined> = [];
    const axios = {
      request: async (config: { headers?: Record<string, unknown> }) => {
        seen.push(config.headers);
        return { status: 200, statusText: "OK", data: {}, headers: {} };
      },
    };
    const http = HTTP.create({ baseUrl: "https://one.example", headers: { Authorization: "Bearer abc" }, transport: createAxiosTransport(axios as never) });
    await http.get({ headers: perCall } as never);
    return seen[0];
  };

  it("removes an inherited header with a per-call null, whatever the casing", async () => {
    expect(await sentWith({ authorization: null })).toEqual({});
  });

  it("replaces an inherited header with a per-call value of another casing, leaving one header", async () => {
    expect(await sentWith({ AUTHORIZATION: "x" })).toEqual({ AUTHORIZATION: "x" });
  });
});

describe("AxiosTransport.send with a .raw(...) body", () => {
  const mockAxios = { request: vi.fn() };
  const transport = createAxiosTransport(mockAxios);
  const rawRequest = (body: string | ArrayBuffer | ArrayBufferView, headers: Record<string, string> = {}) => {
    const request = new HTTPRequest({ baseUrl: "https://example.com", method: "POST" });
    request.headers = headers;
    request.data = body;
    request.rawBody = true;
    return request;
  };
  const sent = () => mockAxios.request.mock.calls[0]?.[0] as { data: unknown; headers: Record<string, unknown> };

  beforeEach(() => {
    vi.clearAllMocks();
    mockAxios.request.mockResolvedValue({ status: 200, statusText: "OK", data: {}, headers: {} });
  });

  it("sends a string as its UTF-8 bytes and turns axios's default content type off", async () => {
    await transport.send(rawRequest("héllo"), {});
    expect(Buffer.isBuffer(sent().data)).toBe(true);
    expect((sent().data as Buffer).toString("utf8")).toBe("héllo");
    expect(sent().headers).toEqual({ "Content-Type": false });
  });

  it("keeps an explicit content type, in any casing, and a per-call one", async () => {
    await transport.send(rawRequest("abc", { "content-type": "text/csv" }), {});
    expect(sent().headers).toEqual({ "content-type": "text/csv" });
    mockAxios.request.mockClear();
    await transport.send(rawRequest("abc"), { headers: { "Content-Type": "text/plain" } });
    expect(sent().headers).toEqual({ "Content-Type": "text/plain" });
  });

  it("sends exactly the bytes of a view, not the whole buffer under it", async () => {
    const whole = new Uint8Array([1, 2, 3, 4, 5]);
    await transport.send(rawRequest(whole.subarray(1, 3)), {});
    expect(Array.from(new Uint8Array(sent().data as ArrayBuffer))).toEqual([2, 3]);
  });

  it("leaves a body that was not set with .raw as it was", async () => {
    const request = new HTTPRequest({ baseUrl: "https://example.com", method: "POST" });
    request.data = "text";
    await transport.send(request, {});
    expect(sent().data).toBe("text");
    expect(sent().headers).toEqual({});
  });
});
