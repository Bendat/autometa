import { afterEach, describe, expect, it } from "vitest";
import { HTTPBodyError } from "../body-errors";
import { errorViewState } from "../errors";
import { transformResponse } from "../transform-response";

const utf8 = (text: string) => new TextEncoder().encode(text);

/** `transformResponse` as a client calls it: the body, and the headers it came with. */
function read(data: unknown, contentType?: string, extra: Parameters<typeof transformResponse>[1] = {}) {
  return transformResponse(data, {
    status: 200,
    headers: contentType === undefined ? {} : { "content-type": contentType },
    ...extra,
  });
}

function failure(run: () => unknown): HTTPBodyError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(HTTPBodyError);
    return error as HTTPBodyError;
  }
  throw new Error("expected the read to fail");
}

describe("transformResponse: a JSON content type", () => {
  it.each([
    "application/json",
    "application/json; charset=utf-8",
    "APPLICATION/JSON",
    "application/problem+json",
    "application/vnd.api+json",
    "application/ld+json; profile=x",
  ])("parses a body sent as %s", (type) => {
    expect(read(utf8('{"foo":"bar"}'), type)).toEqual({ foo: "bar" });
    expect(read('{"foo":"bar"}', type)).toEqual({ foo: "bar" });
    expect(read(utf8("[1,2,3]"), type)).toEqual([1, 2, 3]);
  });

  it("parses a scalar JSON document into the scalar", () => {
    expect(read(utf8("123"), "application/json")).toBe(123);
    expect(read(utf8("true"), "application/json")).toBe(true);
    expect(read(utf8('"hello"'), "application/json")).toBe("hello");
    expect(read(utf8("null"), "application/json")).toBeNull();
  });

  it("reads the bytes of a view, a buffer and a Node Buffer alike", () => {
    const bytes = utf8('{"foo":"bar"}');
    expect(read(bytes.buffer, "application/json")).toEqual({ foo: "bar" });
    const padded = new Uint8Array(bytes.length + 4);
    padded.set(bytes, 2);
    expect(read(padded.subarray(2, 2 + bytes.length), "application/json")).toEqual({ foo: "bar" });
    expect(read(Buffer.from('{"foo":"bar"}'), "application/json")).toEqual({ foo: "bar" });
  });

  it("drops a byte order mark", () => {
    expect(read(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('{"a":1}')]), "application/json")).toEqual({ a: 1 });
  });

  it("returns a body a transport has already parsed as it is", () => {
    const parsed = { foo: "bar" };
    expect(read(parsed, "application/json")).toBe(parsed);
  });

  it("fails with AM4110 for a success whose body is not JSON, naming the status, the content type and an excerpt", () => {
    const html = "<!doctype html><html><body><h1>Bad gateway</h1></body></html>";
    const error = failure(() => read(utf8(html), "application/json", { status: 200 }));
    expect(error.code).toBe("AM4110");
    expect(error.message).toMatch(/^AM4110: /);
    expect(error.message).toContain("200");
    expect(error.message).toContain("application/json");
    expect(error.message).toContain(html);
    expect(error.status).toBe(200);
    expect(error.contentType).toBe("application/json");
    // eslint-disable-next-line no-control-regex
    expect(error.message).not.toMatch(/\u001b/);
  });

  it.each([301, 400, 404, 500, 502, 503])(
    "keeps the body of a %s as text when it claims JSON and is not, so the status is what fails",
    (status) => {
      const html = "<!doctype html><html><body>Bad gateway</body></html>";
      expect(read(utf8(html), "application/json", { status })).toBe(html);
      expect(read(html, "application/problem+json", { status })).toBe(html);
    }
  );

  it("decodes that text by the charset, and as UTF-8 when the charset is unknown", () => {
    const latin1 = new Uint8Array([0x3c, 0x70, 0x3e, 0x63, 0x61, 0x66, 0xe9]); // "<p>café" in ISO-8859-1
    expect(read(latin1, "application/json; charset=latin1", { status: 502 })).toBe("<p>café");
    expect(read(utf8("<p>☕"), "application/json; charset=klingon", { status: 502 })).toBe("<p>☕");
  });

  it("still parses a body that is JSON, whatever the status", () => {
    expect(read(utf8('{"title":"Bad gateway"}'), "application/problem+json", { status: 502 })).toEqual({ title: "Bad gateway" });
  });

  it("leaves a body that is not JSON text under .parseAs(json) on a status that is not a success, and fails on a success", () => {
    expect(read(utf8("<p>no</p>"), "text/html", { parseAs: "json", status: 503 })).toBe("<p>no</p>");
    expect(failure(() => read(utf8("<p>no</p>"), "text/html", { parseAs: "json", status: 200 })).code).toBe("AM4110");
  });

  it("quotes only the start of a long body that is not JSON", () => {
    const body = `<p>${"x".repeat(2000)}</p>`;
    const error = failure(() => read(body, "application/problem+json"));
    expect(error.message).toContain(body.slice(0, 500));
    expect(error.message).not.toContain(body);
    expect(error.message.length).toBeLessThan(1200);
  });

  it("fails for text that is almost JSON", () => {
    expect(failure(() => read("{'a': 1}", "application/json")).code).toBe("AM4110");
    expect(failure(() => read("not-json", "application/json")).code).toBe("AM4110");
  });
});

describe("transformResponse: text", () => {
  it.each(["text/plain", "text/html; charset=utf-8", "text/csv", "text/markdown", "TEXT/PLAIN"])(
    "returns a string for %s, however it looks",
    (type) => {
      expect(read(utf8("hello"), type)).toBe("hello");
      expect(read(utf8("123"), type)).toBe("123");
      expect(read(utf8("true"), type)).toBe("true");
      expect(read(utf8('{"a":1}'), type)).toBe('{"a":1}');
    }
  );

  it("decodes UTF-8 by default", () => {
    expect(read(utf8("héllo ☕"), "text/plain")).toBe("héllo ☕");
  });

  it("decodes by the charset parameter, latin1 included", () => {
    const latin1 = new Uint8Array([0x63, 0x61, 0x66, 0xe9]); // "café" in ISO-8859-1
    expect(read(latin1, "text/plain; charset=latin1")).toBe("café");
    expect(read(latin1, 'text/plain; charset="ISO-8859-1"')).toBe("café");
    expect(read(latin1, "text/plain; Charset=iso-8859-1")).toBe("café");
    expect(read(new Uint8Array([0x68, 0x00, 0x69, 0x00]), "text/plain; charset=utf-16le")).toBe("hi");
  });

  it("returns XML as text", () => {
    const xml = '<?xml version="1.0"?><root><a>1</a></root>';
    expect(read(utf8(xml), "application/xml")).toBe(xml);
    expect(read(utf8(xml), "text/xml")).toBe(xml);
    expect(read(utf8(xml), "application/atom+xml")).toBe(xml);
    expect(read(utf8(xml), "image/svg+xml")).toBe(xml);
  });

  it("returns a body a transport has already decoded as it is", () => {
    expect(read("hello", "text/plain")).toBe("hello");
    expect(read("123", "text/plain")).toBe("123");
  });

  it("fails with AM4111 for a charset the runtime cannot decode", () => {
    const error = failure(() => read(utf8("x"), "text/plain; charset=klingon", { status: 200 }));
    expect(error.code).toBe("AM4111");
    expect(error.message).toMatch(/^AM4111: /);
    expect(error.message).toContain("klingon");
    expect(error.message).toContain("text/plain");
  });
});

describe("transformResponse: bytes", () => {
  it.each(["image/png", "application/octet-stream", "application/pdf", "application/zip", "audio/mpeg", "font/woff2"])(
    "returns bytes for %s",
    (type) => {
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const result = read(png, type);
      expect(result).toBeInstanceOf(Uint8Array);
      expect([...(result as Uint8Array)]).toEqual([...png]);
    }
  );

  it("returns bytes even when they happen to be valid UTF-8", () => {
    const result = read(utf8("123"), "application/octet-stream");
    expect(result).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(result as Uint8Array)).toBe("123");
  });

  it("returns exactly the bytes of a view, not the buffer under it", () => {
    const whole = new Uint8Array([1, 2, 3, 4, 5]);
    expect([...(read(whole.subarray(1, 4), "image/png") as Uint8Array)]).toEqual([2, 3, 4]);
    expect([...(read(whole.buffer, "image/png") as Uint8Array)]).toEqual([1, 2, 3, 4, 5]);
  });

  it("turns a Node Buffer into a plain Uint8Array", () => {
    const result = read(Buffer.from([1, 2, 3]), "image/png") as Uint8Array;
    expect(Buffer.isBuffer(result)).toBe(false);
    expect([...result]).toEqual([1, 2, 3]);
  });

  it("encodes a body a transport handed over as text", () => {
    const result = read("abc", "application/octet-stream") as Uint8Array;
    expect([...result]).toEqual([0x61, 0x62, 0x63]);
  });
});

describe("transformResponse: no body", () => {
  it.each([204, 205, 304])("is undefined for a %s, whatever the transport handed over", (status) => {
    expect(read(utf8("ignored"), "application/json", { status })).toBeUndefined();
    expect(read(undefined, undefined, { status })).toBeUndefined();
  });

  it("is undefined for a HEAD, in any casing", () => {
    expect(read(utf8("ignored"), "text/plain", { method: "HEAD" })).toBeUndefined();
    expect(read(utf8("ignored"), "text/plain", { method: "head" })).toBeUndefined();
  });

  it.each([
    ["no data", undefined],
    ["null", null],
    ["empty bytes", new Uint8Array(0)],
    ["an empty buffer", new ArrayBuffer(0)],
    ["an empty string", ""],
  ])("is undefined for %s, under any type", (_name, data) => {
    for (const type of [undefined, "application/json", "text/plain", "image/png"]) {
      expect(read(data, type)).toBeUndefined();
    }
  });

  it("is undefined for a JSON body that is only white space", () => {
    expect(read(utf8("  \n"), "application/json")).toBeUndefined();
  });
});

describe("transformResponse: no content type", () => {
  it("returns a string for bytes that are valid UTF-8", () => {
    expect(read(utf8("hello"), undefined)).toBe("hello");
    expect(read(utf8("héllo ☕"), undefined)).toBe("héllo ☕");
  });

  it("never sniffs JSON: a number, a boolean, an object and a null stay text", () => {
    expect(read(utf8("123"), undefined)).toBe("123");
    expect(read(utf8("12.34"), undefined)).toBe("12.34");
    expect(read(utf8("true"), undefined)).toBe("true");
    expect(read(utf8("null"), undefined)).toBe("null");
    expect(read(utf8('{"a":1}'), undefined)).toBe('{"a":1}');
    expect(read("123", undefined)).toBe("123");
  });

  it("does not turn the text `undefined` into undefined", () => {
    expect(read(utf8("undefined"), undefined)).toBe("undefined");
  });

  it("returns bytes when they are not valid UTF-8", () => {
    const result = read(new Uint8Array([0xff, 0xfe, 0x00, 0x80]), undefined);
    expect(result).toBeInstanceOf(Uint8Array);
    expect([...(result as Uint8Array)]).toEqual([0xff, 0xfe, 0x00, 0x80]);
  });

  it("treats a header that is not a media type as no content type", () => {
    expect(read(utf8("123"), "")).toBe("123");
    expect(read(utf8("123"), "   ")).toBe("123");
  });
});

describe("transformResponse: headers and bodies a transport already shaped", () => {
  it("finds the content type whatever the header's casing, and takes the first of several", () => {
    expect(transformResponse(utf8('{"a":1}'), { status: 200, headers: { "Content-Type": "application/json" } })).toEqual({ a: 1 });
    expect(
      transformResponse(utf8('{"a":1}'), { status: 200, headers: { "content-type": ["application/json", "text/plain"] } })
    ).toEqual({ a: 1 });
  });

  it("returns objects, numbers and booleans a transport parsed itself as they are", () => {
    const parsed = { a: 1 };
    expect(read(parsed, undefined)).toBe(parsed);
    expect(read(7, undefined)).toBe(7);
    expect(read(false, undefined)).toBe(false);
    const stream = { pipe: () => undefined };
    expect(read(stream, "application/json")).toBe(stream);
  });
});

describe("transformResponse: the explicit override", () => {
  it('reads a body as JSON with parseAs "json", whatever its content type says', () => {
    expect(read(utf8('{"a":1}'), "text/plain", { parseAs: "json" })).toEqual({ a: 1 });
    expect(read(utf8('{"a":1}'), undefined, { parseAs: "json" })).toEqual({ a: 1 });
    expect(read(utf8("123"), "text/html", { parseAs: "json" })).toBe(123);
    expect(read('{"a":1}', "application/octet-stream", { parseAs: "json" })).toEqual({ a: 1 });
  });

  it('fails with AM4110 when parseAs "json" meets a body that is not JSON, and says why it tried', () => {
    const error = failure(() => read(utf8("<p>no</p>"), "text/html", { parseAs: "json", status: 200 }));
    expect(error.code).toBe("AM4110");
    expect(error.message).toContain("text/html");
    expect(error.message).toContain("<p>no</p>");
    expect(error.message).toContain('parseAs("json")');
  });

  it('reads a body as text with parseAs "text", even JSON and bytes', () => {
    expect(read(utf8('{"a":1}'), "application/json", { parseAs: "text" })).toBe('{"a":1}');
    expect(read(utf8("abc"), "application/octet-stream", { parseAs: "text" })).toBe("abc");
    expect(read(utf8("abc"), undefined, { parseAs: "text" })).toBe("abc");
  });

  it('reads a body as bytes with parseAs "bytes", even text and JSON', () => {
    const json = read(utf8('{"a":1}'), "application/json", { parseAs: "bytes" });
    expect(json).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(json as Uint8Array)).toBe('{"a":1}');
    expect(read(utf8("abc"), "text/plain", { parseAs: "bytes" })).toBeInstanceOf(Uint8Array);
    expect(read(utf8("abc"), undefined, { parseAs: "bytes" })).toBeInstanceOf(Uint8Array);
  });

  it("leaves a body with no content to read undefined", () => {
    expect(read(undefined, "application/json", { parseAs: "json" })).toBeUndefined();
    expect(read(utf8("x"), "application/json", { parseAs: "json", status: 204 })).toBeUndefined();
  });
});

describe("transformResponse: a secret in a body that is not JSON (AM4110)", () => {
  const SECRET = "cafe-secret-key-7731";
  afterEach(() => errorViewState.clear());

  function maskingSecrets() {
    errorViewState.set({
      request: (request) => request,
      response: (response) => response,
      text: (text) => text.split(SECRET).join("\u2039CAFE_API_KEY\u203a"),
    });
  }

  it("masks a secret the parser quotes past the excerpt, and never shows its value", () => {
    maskingSecrets();
    const body = `${" ".repeat(600)}${SECRET} and the rest`;
    const error = failure(() => read(utf8(body), "application/json", { status: 200 }));
    expect(error.code).toBe("AM4110");
    expect(error.message).not.toContain(SECRET);
    // Not even the part the parser's own window would have quoted: it quotes the masked text, so it shows the mask (the
    // parser's window may cut the mask's name short).
    expect(error.message).not.toContain(SECRET.slice(0, 8));
    expect(error.message).toContain("\u2039CAFE_API");
    expect(error.excerpt).not.toContain(SECRET);
    expect(String(error.cause instanceof Error ? error.cause.message : "")).not.toContain(SECRET);
  });

  it("masks a secret in the excerpt and bounds the parser's own words", () => {
    maskingSecrets();
    const error = failure(() => read(`<p>${SECRET}</p>`, "application/json", { status: 200 }));
    expect(error.message).not.toContain(SECRET);
    expect(error.message.length).toBeLessThan(1200);
  });
});
