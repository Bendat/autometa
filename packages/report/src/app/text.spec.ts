// This test runs in Node; the app's own type check (tsconfig.app.json) loads no Node types.
/// <reference types="node" />
import { describe, expect, it } from "vitest";

import type { Attachment } from "../model/types.js";
import { hopTarget, redirectCount, textOf, withoutTrailingNewlines } from "./text.js";

const attachment = (overrides: Partial<Attachment>): Attachment => ({
  id: "a1",
  mediaType: "text/plain",
  body: "",
  base64: false,
  ...overrides,
});
const b64 = (text: string): string =>
  Buffer.from(text, "utf8").toString("base64");

describe("the text of an attachment", () => {
  it("is the body as it is when it was written as text", () => {
    expect(textOf(attachment({ body: "hello" }))).toBe("hello");
  });

  it("decodes a base64 JSON attachment to UTF-8", () => {
    const body = b64('{"drink":"café","size":"L"}');
    expect(
      textOf(attachment({ mediaType: "application/json", body, base64: true }))
    ).toBe('{"drink":"café","size":"L"}');
  });

  it("decodes base64 text, +json and +xml bodies", () => {
    for (const mediaType of [
      "text/plain; charset=utf-8",
      "application/problem+json",
      "image/svg+xml",
      "application/xml",
    ]) {
      expect(
        textOf(attachment({ mediaType, body: b64("<a>é</a>"), base64: true }))
      ).toBe("<a>é</a>");
    }
  });

  it("leaves a binary body as the base64 it is", () => {
    const body = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");
    expect(
      textOf(attachment({ mediaType: "image/png", body, base64: true }))
    ).toBe(body);
  });

  it("leaves a base64 body that is not UTF-8 text as it is", () => {
    const body = Buffer.from([0xff, 0xfe, 0x00, 0x80]).toString("base64");
    expect(
      textOf(attachment({ mediaType: "text/plain", body, base64: true }))
    ).toBe(body);
  });
});

describe("what an exchange says about its redirects", () => {
  it("counts them in the words a person says", () => {
    expect(redirectCount([])).toBeUndefined();
    expect(redirectCount([{ status: 302, url: "https://cafe.example.test/a" }])).toBe("1 redirect");
    expect(
      redirectCount([
        { status: 302, url: "https://cafe.example.test/a" },
        { status: 303, url: "https://cafe.example.test/b" },
      ])
    ).toBe("2 redirects");
  });

  it("names where a hop went: the Location resolved against the URL that was asked", () => {
    expect(hopTarget({ status: 302, url: "https://cafe.example.test/orders/o_1", location: "/files/o_1" })).toBe(
      "https://cafe.example.test/files/o_1"
    );
    expect(hopTarget({ status: 302, url: "https://cafe.example.test/a/b", location: "../c" })).toBe("https://cafe.example.test/c");
    expect(hopTarget({ status: 302, url: "https://cafe.example.test/a", location: "https://storage.example.test/f?sig=‹masked›" })).toBe(
      "https://storage.example.test/f?sig=‹masked›"
    );
    expect(hopTarget({ status: 302, url: "https://cafe.example.test/a" })).toBeUndefined();
  });

  it("keeps a masked Location as it is, never re-encoding the mask", () => {
    expect(hopTarget({ status: 302, url: "https://cafe.example.test/a", location: "/f?sig=‹masked›&x=1" })).toBe(
      "https://cafe.example.test/f?sig=‹masked›&x=1"
    );
  });
});

describe("withoutTrailingNewlines", () => {
  it("drops the newlines at the end and keeps those inside", () => {
    expect(withoutTrailingNewlines("a\n\nb\n\n")).toBe("a\n\nb");
    expect(withoutTrailingNewlines("\n\n")).toBe("");
    expect(withoutTrailingNewlines("a\r\n")).toBe("a\r");
  });

  it("reads a long run of newlines inside a log entry in linear time", () => {
    const text = `a${"\n".repeat(100_000)}b`;
    const started = performance.now();
    expect(withoutTrailingNewlines(text)).toBe(text);
    expect(performance.now() - started).toBeLessThan(2_000);
  }, 120_000);
});
