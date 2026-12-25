import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import * as zlib from "node:zlib";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createFetchTransport, type FetchLike } from "../fetch-transport";
import { HTTP } from "../http";
import { createUndiciTransport, undiciFetch } from "../undici";
import { codingsOf, decoded } from "../undici/decode";
import { Agent } from "undici";

let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (request.url === "/choices" || request.url === "/unchanged") {
        response.writeHead(request.url === "/choices" ? 300 : 304, { location: "/menu" });
        return response.end();
      }
      if (request.url === "/old-menu") {
        response.writeHead(302, { location: "/menu" });
        return response.end("moved");
      }
      if (request.url === "/orders" && request.method === "POST") {
        response.writeHead(201, { "content-type": "application/json", "set-cookie": ["a=1", "b=2"] });
        return response.end(JSON.stringify({ received: JSON.parse(body), till: request.headers["x-till"] }));
      }
      if (request.url === "/slow") {
        return setTimeout(() => response.end("late"), 2000);
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ items: ["espresso", "latte"] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("the undici transport (D-210)", () => {
  it("sends through the ordinary client: a GET, a POST with JSON and headers, a followed redirect", async () => {
    const transport = createUndiciTransport();
    try {
      const http = HTTP.create({ transport }).url(base);
      const menu = await http.route("old-menu").get<{ items: string[] }>();
      expect(menu.status).toBe(200);
      expect(menu.data.items).toEqual(["espresso", "latte"]);
      expect(menu.redirects?.map((hop) => hop.status)).toEqual([302]);
      const order = await http.route("orders").header("x-till", "3").data({ item: "latte" }).post<{ received: unknown; till: string }>();
      expect(order.status).toBe(201);
      expect(order.statusText).toBe("Created");
      expect(order.data).toEqual({ received: { item: "latte" }, till: "3" });
    } finally {
      await transport.close();
    }
  });

  it("rejects a refused connection as fetch does: fetch failed, with the code on its cause", async () => {
    const agent = new Agent();
    // A port that was free a moment ago: nothing listens there.
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const refused = `http://127.0.0.1:${port}/menu`;
    const viaUndici = await undiciFetch(agent)(refused).then(() => undefined, (error: unknown) => error as TypeError & { cause?: { code?: string } });
    const viaFetch = await fetch(refused).then(() => undefined, (error: unknown) => error as TypeError & { cause?: { code?: string } });
    expect(viaUndici).toBeInstanceOf(TypeError);
    expect(viaUndici?.message).toBe(viaFetch?.message);
    expect(viaFetch?.cause?.code).toBe("ECONNREFUSED");
    expect(viaUndici?.cause?.code).toBe(viaFetch?.cause?.code);
    await agent.close();
  });

  it.each([
    ["a 300", "choices", 300],
    ["a 304", "unchanged", 304],
  ])("answers %s with a Location when redirects are refused, as fetch does", async (_kind, path, status) => {
    const agent = new Agent();
    try {
      const fetched = await fetch(`${base}/${path}`, { redirect: "error" });
      const response = await undiciFetch(agent)(`${base}/${path}`, { redirect: "error" });
      expect(fetched.status).toBe(status);
      expect(response.status).toBe(status);
      await response.text();
    } finally {
      await agent.close();
    }
  });

  it("rejects an aborted request with the signal's reason, as fetch does", async () => {
    const agent = new Agent();
    const controller = new AbortController();
    const reason = new Error("the load stopped");
    setTimeout(() => controller.abort(reason), 50);
    await expect(undiciFetch(agent)(`${base}/slow`, { signal: controller.signal })).rejects.toBe(reason);
    await agent.close();
  });

  it("gives the same response as the fetch transport for the same request", async () => {
    const transport = createUndiciTransport({ connections: 2 });
    try {
      const viaUndici = await HTTP.create({ transport }).url(base).route("orders").data({ item: "mocha" }).post();
      const viaFetch = await HTTP.create({ transport: createFetchTransport() }).url(base).route("orders").data({ item: "mocha" }).post();
      expect(viaUndici.status).toBe(viaFetch.status);
      expect(viaUndici.data).toEqual(viaFetch.data);
      expect(viaUndici.headers["content-type"]).toBe(viaFetch.headers["content-type"]);
    } finally {
      await transport.close();
    }
  });

  it("fails a refused request through the client exactly as the fetch transport does", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const transport = createUndiciTransport();
    const failure = async (client: HTTP) =>
      client.url(url).route("menu").get().then(() => undefined, (error: unknown) => error as Error & { code?: string; name: string });
    try {
      const viaUndici = await failure(HTTP.create({ transport }));
      const viaFetch = await failure(HTTP.create({ transport: createFetchTransport() }));
      expect(viaUndici?.name).toBe(viaFetch?.name);
      expect(viaUndici?.code).toBe(viaFetch?.code);
      expect(viaUndici?.message).toBe(viaFetch?.message);
    } finally {
      await transport.close();
    }
  });
});

describe("the content type a body generates", () => {
  let echo: Server;
  let url: string;

  beforeAll(async () => {
    echo = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", async () => {
        const type = request.headers["content-type"] ?? null;
        const raw = Buffer.concat(chunks);
        const parts: [string, string][] = [];
        if (type?.startsWith("multipart/form-data; boundary=")) {
          const form = await new Response(raw, { headers: { "content-type": type } }).formData();
          for (const [name, value] of form) {
            parts.push([name, typeof value === "string" ? value : `${value.name}|${value.type}|${await value.text()}`]);
          }
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ type, parts, text: parts.length > 0 ? null : raw.toString() }));
      });
    });
    await new Promise<void>((resolve) => echo.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(echo.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => echo.close(() => resolve()));
  });

  interface Received {
    type: string | null;
    parts: [string, string][];
    text: string | null;
  }

  const menuForm = (): FormData => {
    const form = new FormData();
    form.append("drink", "espresso");
    form.append("menu", new Blob(["espresso,2\n"], { type: "text/csv" }), "menu.csv");
    return form;
  };

  const sendBoth = async (body: () => unknown, headers: Record<string, string> = {}) => {
    const transport = createUndiciTransport();
    const send = async (client: HTTP) => {
      let request = client.url(url).route("echo").data(body());
      for (const [name, value] of Object.entries(headers)) request = request.header(name, value);
      return (await request.post<Received>()).data;
    };
    try {
      return {
        viaUndici: await send(HTTP.create({ transport })),
        viaFetch: await send(HTTP.create({ transport: createFetchTransport() })),
      };
    } finally {
      await transport.close();
    }
  };

  it("sends a FormData as multipart with its boundary, so both parts arrive", async () => {
    const { viaUndici, viaFetch } = await sendBoth(menuForm);
    expect(viaFetch.type).toMatch(/^multipart\/form-data; boundary=/);
    expect(viaUndici.type).toMatch(/^multipart\/form-data; boundary=/);
    expect(viaUndici.parts).toEqual([
      ["drink", "espresso"],
      ["menu", "menu.csv|text/csv|espresso,2\n"],
    ]);
    expect(viaUndici.parts).toEqual(viaFetch.parts);
  });

  it.each([
    ["URLSearchParams", () => new URLSearchParams({ drink: "flat white" }), "application/x-www-form-urlencoded;charset=UTF-8"],
    ["a typed Blob", () => new Blob(["espresso"], { type: "text/plain" }), "text/plain"],
    ["an untyped Blob", () => new Blob(["espresso"]), null],
    ["a string", () => "espresso", "text/plain;charset=UTF-8"],
    ["bytes", () => new TextEncoder().encode("espresso"), null],
  ])("sends %s with the content type fetch gives it", async (_, body, type) => {
    const { viaUndici, viaFetch } = await sendBoth(body);
    expect(viaFetch.type).toBe(type);
    expect(viaUndici).toEqual(viaFetch);
  });

  it.each([
    ["URLSearchParams", () => new URLSearchParams({ drink: "mocha" })],
    ["a typed Blob", () => new Blob(["mocha"], { type: "text/plain" })],
    ["a string", () => "mocha"],
  ])("keeps the caller's content type for %s, however it is cased", async (_, body) => {
    const { viaUndici, viaFetch } = await sendBoth(body, { "CONTENT-type": "application/vnd.cafe-order" });
    expect(viaUndici.type).toBe("application/vnd.cafe-order");
    expect(viaUndici).toEqual(viaFetch);
  });
});

describe("a compressed response", () => {
  const order = JSON.stringify({ items: Array.from({ length: 500 }, (_, index) => `espresso ${index}`) });
  const plain = Buffer.from(order);
  const zstd = (zlib as unknown as { zstdCompressSync?: (input: Buffer) => Buffer }).zstdCompressSync;

  const cases: Record<string, { encoding?: string | string[]; bytes: Buffer }> = {
    uncompressed: { bytes: plain },
    gzip: { encoding: "gzip", bytes: zlib.gzipSync(plain) },
    "x-gzip, in capitals": { encoding: "X-GZIP", bytes: zlib.gzipSync(plain) },
    deflate: { encoding: "deflate", bytes: zlib.deflateSync(plain) },
    "deflate without its zlib header": { encoding: "deflate", bytes: zlib.deflateRawSync(plain) },
    br: { encoding: "br", bytes: zlib.brotliCompressSync(plain) },
    "gzip then br": { encoding: "gzip, br", bytes: zlib.brotliCompressSync(zlib.gzipSync(plain)) },
    "two header lines": { encoding: ["gzip", "br"], bytes: zlib.brotliCompressSync(zlib.gzipSync(plain)) },
    "an unknown coding": { encoding: "latte", bytes: plain },
    "an unknown coding beside a known one": { encoding: "gzip, latte", bytes: zlib.gzipSync(plain) },
    identity: { encoding: "identity, gzip", bytes: zlib.gzipSync(plain) },
    "a truncated gzip": { encoding: "gzip", bytes: zlib.gzipSync(plain).subarray(0, 200) },
    "an empty gzip": { encoding: "gzip", bytes: Buffer.alloc(0) },
    ...(zstd ? { zstd: { encoding: "zstd", bytes: zstd(plain) } } : {}),
  };

  let compressing: Server;
  let url: string;
  let closedEarly: () => void;

  beforeAll(async () => {
    compressing = createServer((request, response) => {
      const name = decodeURIComponent((request.url ?? "/").slice(1));
      if (name.startsWith("endless ")) {
        // A response that sends a flushed first chunk and then stays open, in the coding the name gives.
        const kind = name.slice("endless ".length);
        response.on("close", () => closedEarly());
        response.writeHead(200, { "content-encoding": kind === "raw deflate" ? "deflate" : kind });
        const compressor =
          kind === "gzip"
            ? zlib.createGzip()
            : kind === "br"
              ? zlib.createBrotliCompress()
              : kind === "deflate"
                ? zlib.createDeflate()
                : zlib.createDeflateRaw();
        compressor.pipe(response);
        compressor.write("espresso");
        return compressor.flush();
      }
      if (name === "corrupt") {
        response.writeHead(200, { "content-encoding": "gzip" });
        return response.end("not gzip at all");
      }
      if (name === "stacked") {
        response.writeHead(200, { "content-encoding": Array(6).fill("gzip").join(", ") });
        return response.end("espresso");
      }
      const found = cases[name];
      if (!found) return response.writeHead(404).end();
      response.writeHead(200, {
        "content-type": "application/json",
        "content-length": found.bytes.length,
        ...(found.encoding ? { "content-encoding": found.encoding } : {}),
      });
      response.end(found.bytes);
    });
    await new Promise<void>((resolve) => compressing.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(compressing.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    compressing.closeAllConnections();
    await new Promise<void>((resolve) => compressing.close(() => resolve()));
  });

  const read = async (fetchLike: FetchLike, name: string, how: "arrayBuffer" | "text" | "stream") => {
    const response = await fetchLike(`${url}/${encodeURIComponent(name)}`, {});
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      if (key === "content-encoding" || key === "content-length") headers[key] = value;
    });
    const body =
      how === "text"
        ? Buffer.from((await response.text?.()) ?? "")
        : how === "arrayBuffer"
          ? Buffer.from((await response.arrayBuffer?.()) ?? new ArrayBuffer(0))
          : Buffer.from(await new Response(response.body as ReadableStream).arrayBuffer());
    return { headers, body: body.toString("base64") };
  };

  describe.each(["arrayBuffer", "text", "stream"] as const)("read as %s", (how) => {
    it.each(Object.keys(cases))("reads %s as fetch does, headers included", async (name) => {
      const agent = new Agent();
      try {
        expect(await read(undiciFetch(agent), name, how)).toEqual(await read(fetch as unknown as FetchLike, name, how));
      } finally {
        await agent.close();
      }
    });
  });

  it.each(["gzip", "deflate", "br"])("gives the client the decoded %s, buffered and streamed", async (name) => {
    const transport = createUndiciTransport();
    try {
      const http = HTTP.create({ transport }).url(url);
      expect((await http.route(name).get()).data).toEqual(JSON.parse(order));
      const streamed = await http.route(name).asStream().get();
      expect(await new Response(streamed.data as ReadableStream).text()).toBe(order);
    } finally {
      await transport.close();
    }
  });

  it.each(["corrupt", "stacked"])("fails a %s response as fetch does", async (name) => {
    const transport = createUndiciTransport();
    const failure = async (client: HTTP) =>
      client.url(url).route(name).get().then(() => undefined, (error: unknown) => error as Error & { cause?: Error });
    try {
      const viaUndici = await failure(HTTP.create({ transport }));
      const viaFetch = await failure(HTTP.create({ transport: createFetchTransport() }));
      expect(viaFetch).toBeInstanceOf(Error);
      expect(viaUndici?.name).toBe(viaFetch?.name);
      expect(viaUndici?.message).toBe(viaFetch?.message);
      expect(viaUndici?.cause?.message).toBe(viaFetch?.cause?.message);
    } finally {
      await transport.close();
    }
  });

  it.each(["gzip", "deflate", "raw deflate", "br"])("lets go of the connection when a decoded %s stream is cancelled", async (kind) => {
    const closed = new Promise<void>((resolve) => (closedEarly = resolve));
    // One connection to the origin: a cancelled response that kept it would stall the request after it.
    const transport = createUndiciTransport({ connections: 1 });
    const http = HTTP.create({ transport }).url(url);
    const response = await http.route(`endless ${kind}`).asStream().get();
    const reader = (response.data as ReadableStream<Uint8Array>).getReader();
    expect(Buffer.from((await reader.read()).value ?? []).toString()).toBe("espresso");
    await reader.cancel();
    await closed;
    expect((await http.route("gzip").get()).data).toEqual(JSON.parse(order));
    await transport.close();
  }, 3000);
});

describe("a streamed upload", () => {
  // The server answers with what it received; `firstChunk` resolves when the first bytes of a request arrive, so a
  // source can wait for the server to have read what it sent so far, which only a body sent as it comes can do.
  let uploads: Server;
  let url: string;
  let firstChunk: () => void = () => undefined;
  const agent = new Agent();

  beforeAll(async () => {
    uploads = createServer((request, response) => {
      const hash = createHash("sha256");
      let bytes = 0;
      request.on("data", (chunk: Buffer) => {
        if (bytes === 0) firstChunk();
        bytes += chunk.length;
        hash.update(chunk);
      });
      request.on("end", () => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ bytes, sha256: hash.digest("hex") }));
      });
    });
    await new Promise<void>((resolve) => uploads.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(uploads.address() as AddressInfo).port}/receipts`;
  });

  afterAll(async () => {
    await agent.close();
    await new Promise<void>((resolve) => uploads.close(() => resolve()));
  });

  const CHUNK = Buffer.alloc(64 * 1024, "receipt line\n");
  const CHUNKS = 64;

  /** The first chunk, then the rest once the server has the first: a buffered body never gets past the wait. */
  async function* receipts(): AsyncGenerator<Buffer> {
    const seen = new Promise<void>((resolve) => (firstChunk = resolve));
    yield CHUNK;
    await seen;
    for (let i = 1; i < CHUNKS; i += 1) yield CHUNK;
  }

  const expected = (): { bytes: number; sha256: string } => {
    const hash = createHash("sha256");
    for (let i = 0; i < CHUNKS; i += 1) hash.update(CHUNK);
    return { bytes: CHUNK.length * CHUNKS, sha256: hash.digest("hex") };
  };

  it.each([
    ["a Node Readable", () => Readable.from(receipts())],
    ["an async iterable", () => receipts()],
  ])("sends %s as it comes, and it arrives intact", async (_kind, body) => {
    const response = await undiciFetch(agent)(url, { method: "POST", body: body() });
    expect(response.status).toBe(200);
    expect(JSON.parse(await response.text())).toEqual(expected());
  }, 5000);

  it.each([
    ["a Node Readable", () => new Readable({ read: () => undefined })],
    [
      "an async iterable",
      () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<Uint8Array>>(() => undefined) }) }),
    ],
  ])("gives up on %s that stalls when the signal aborts, as fetch does", async (_kind, body) => {
    const controller = new AbortController();
    const reason = new Error("the till gave up");
    setTimeout(() => controller.abort(reason), 50);
    await expect(undiciFetch(agent)(url, { method: "POST", body: body(), signal: controller.signal })).rejects.toBe(reason);
  }, 2000);
});

describe("a decoder with no reader", () => {
  // 32 MiB that compress to a few KiB: one chunk of the body inflates to all of it. A decoder that keeps to its reader's
  // pace holds a chunk or two while nothing reads; one that decodes ahead holds the whole of it.
  const plain = Buffer.alloc(32 * 1024 * 1024, "espresso, latte, flat white\n");

  it.each([
    ["gzip", zlib.gzipSync(plain)],
    ["deflate", zlib.deflateSync(plain)],
    ["deflate without its zlib header", zlib.deflateRawSync(plain)],
    ["br", zlib.brotliCompressSync(plain)],
  ] as const)("decodes a %s body only as fast as it is read, and all of it", async (name, bytes) => {
    const stream = decoded(Readable.from([bytes], { objectMode: false }), codingsOf(name.split(" ")[0]));
    await new Promise((resolve) => setTimeout(resolve, 200));
    // What `read()` hands over in one synchronous go is what was buffered: decoding more takes a turn of the loop.
    let buffered = 0;
    for (let chunk: Buffer | null = stream.read(); chunk !== null; chunk = stream.read()) buffered += chunk.length;
    expect(buffered).toBeLessThan(1024 * 1024);
    let total = buffered;
    for await (const chunk of stream) total += (chunk as Buffer).length;
    expect(total).toBe(plain.length);
  }, 20000);
});

describe("a body the transport does not hand on", () => {
  // Each route sends a body the client will not read: in full, or a first part and then nothing, the response kept open.
  // On one connection to the origin, a body that held it would stall the request after it, and closing would hang.
  let holding: Server;
  let url: string;
  const MIB = Buffer.alloc(1024 * 1024, "receipt line\n");

  const open = (response: import("node:http").ServerResponse, status: number, headers: Record<string, string> = {}): void => {
    response.writeHead(status, headers);
    response.write("a first part, and then nothing");
  };

  beforeAll(async () => {
    holding = createServer((request, response) => {
      request.resume();
      switch (decodeURIComponent((request.url ?? "/").slice(1))) {
        case "205 with a MiB":
          response.writeHead(205, { "content-length": String(MIB.length) });
          return response.end(MIB);
        case "205 kept open":
          return open(response, 205);
        case "204":
          response.writeHead(204);
          return response.end();
        case "304":
          response.writeHead(304, { etag: '"v1"' });
          return response.end();
        case "HEAD":
          response.writeHead(200, { "content-type": "text/plain", "content-length": "11" });
          return response.end();
        case "refused redirect with a MiB":
          response.writeHead(302, { location: "/menu", "content-length": String(MIB.length) });
          return response.end(MIB);
        case "refused redirect kept open":
          return open(response, 302, { location: "/menu" });
        case "followed redirect kept open":
          return open(response, 302, { location: "/menu" });
        case "too many codings, kept open":
          return open(response, 200, { "content-encoding": "gzip, gzip, gzip, gzip, gzip, gzip" });
        default:
          response.writeHead(200, { "content-type": "application/json" });
          return response.end(JSON.stringify({ items: ["espresso", "latte"] }));
      }
    });
    await new Promise<void>((resolve) => holding.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(holding.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    holding.closeAllConnections();
    await new Promise<void>((resolve) => holding.close(() => resolve()));
  });

  type Send = (http: ReturnType<typeof HTTP.create>) => Promise<unknown>;
  const answered = (status: number, data: unknown = null) => (response: unknown) =>
    expect(response).toMatchObject({ status, ...(data === null ? {} : { data }) });
  // The client reports the transport's refusal as its own error, naming the request.
  const refused = (error: unknown) => expect(String(error)).toMatch(/^HTTPTransportError: GET .* failed: /);

  const cases: [string, Send, (outcome: unknown) => void][] = [
    ["205 with a MiB", (http) => http.route("205 with a MiB").get(), answered(205)],
    ["205 kept open", (http) => http.route("205 kept open").get(), answered(205)],
    ["204", (http) => http.route("204").get(), answered(204)],
    ["304", (http) => http.route("304").get(), answered(304)],
    ["HEAD", (http) => http.route("HEAD").head(), answered(200)],
    ["refused redirect with a MiB", (http) => http.route("refused redirect with a MiB").get({ redirect: "error" }).catch((e: unknown) => e), refused],
    ["refused redirect kept open", (http) => http.route("refused redirect kept open").get({ redirect: "error" }).catch((e: unknown) => e), refused],
    ["followed redirect kept open", (http) => http.route("followed redirect kept open").get(), answered(200, { items: ["espresso", "latte"] })],
    ["too many codings, kept open", (http) => http.route("too many codings, kept open").get().catch((e: unknown) => e), refused],
  ];

  it.each(cases)("lets go of the body of a %s, so the next request is answered and close resolves", async (_name, send, check) => {
    const transport = createUndiciTransport({ connections: 1 });
    const http = HTTP.create({ transport }).url(url);
    check(await send(http));
    expect((await http.route("menu").get<{ items: string[] }>()).data.items).toEqual(["espresso", "latte"]);
    await transport.close();
  }, 5000);
});
