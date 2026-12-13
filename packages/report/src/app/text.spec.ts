import { describe, expect, it } from "vitest";

import type { Attachment } from "../model/types.js";
import { textOf } from "./text.js";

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
