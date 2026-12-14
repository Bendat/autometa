import { describe, expect, it } from "vitest";
import { transformResponse } from "../transform-response";

describe("transformResponse", () => {
  it("treats empty string bodies as undefined regardless of plain text setting", () => {
    expect(transformResponse(false, "")).toBeUndefined();
    expect(transformResponse(true, "")).toBeUndefined();
    expect(transformResponse(true, "   ")).toBeUndefined();
  });

  it("returns plain text when non-empty and allowed", () => {
    expect(transformResponse(true, "hello")).toBe("hello");
  });

  it("throws when JSON parsing fails but plain text disallowed", () => {
    expect(() => transformResponse(false, "not-json")).toThrowError();
  });

  it("quotes the body in the error as plain text, with no colour codes", () => {
    const html = "<!doctype html><html><body><h1>Bad gateway</h1></body></html>";
    let message = "";
    try {
      transformResponse(false, html);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("Could not parse response as JSON");
    expect(message).toContain(html);
    // eslint-disable-next-line no-control-regex
    expect(message).not.toMatch(/\u001b/);
  });

  it("quotes only the start of a long body", () => {
    const body = `<p>${"x".repeat(2000)}</p>`;
    let message = "";
    try {
      transformResponse(false, body);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(body.slice(0, 500));
    expect(message).not.toContain(body);
    expect(message.length).toBeLessThan(1000);
  });

  it("returns null/undefined as is", () => {
    expect(transformResponse(false, null)).toBeNull();
    expect(transformResponse(false, undefined)).toBeUndefined();
  });

  it("returns undefined for 'undefined' string", () => {
    expect(transformResponse(false, "undefined")).toBeUndefined();
    expect(transformResponse(false, "UNDEFINED")).toBeUndefined();
  });

  it("parses boolean strings", () => {
    expect(transformResponse(false, "true")).toBe(true);
    expect(transformResponse(false, "false")).toBe(false);
  });

  it("parses number strings", () => {
    expect(transformResponse(false, "123")).toBe(123);
    expect(transformResponse(false, "12.34")).toBe(12.34);
  });

  it("parses JSON strings", () => {
    expect(transformResponse(false, '{"foo":"bar"}')).toEqual({ foo: "bar" });
    expect(transformResponse(false, '[1,2,3]')).toEqual([1, 2, 3]);
  });

  it("returns objects as is", () => {
    const obj = { foo: "bar" };
    expect(transformResponse(false, obj)).toBe(obj);
  });

  it("returns boolean/number primitives as is", () => {
    expect(transformResponse(false, true)).toBe(true);
    expect(transformResponse(false, 123)).toBe(123);
  });

  it("handles ArrayBuffer", () => {
    const buffer = new TextEncoder().encode('{"foo":"bar"}').buffer;
    expect(transformResponse(false, buffer)).toEqual({ foo: "bar" });
  });

  it("handles ArrayBufferView", () => {
    const view = new TextEncoder().encode('{"foo":"bar"}');
    expect(transformResponse(false, view)).toEqual({ foo: "bar" });
  });

  it("handles ArrayBuffer with plain text", () => {
    const buffer = new TextEncoder().encode('hello').buffer;
    expect(transformResponse(true, buffer)).toBe("hello");
  });

  it("uses fallback bufferToString if TextDecoder is missing", () => {
    const originalTextDecoder = globalThis.TextDecoder;
    Object.defineProperty(globalThis, 'TextDecoder', { value: undefined, writable: true });

    try {
      const bytes = new Uint8Array([123, 34, 102, 111, 111, 34, 58, 34, 98, 97, 114, 34, 125]); // {"foo":"bar"}
      expect(transformResponse(false, bytes.buffer)).toEqual({ foo: "bar" });
    } finally {
      globalThis.TextDecoder = originalTextDecoder;
    }
  });
});
