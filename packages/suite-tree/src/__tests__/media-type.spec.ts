import { describe, expect, it } from "vitest";

import { mediaTypeOf } from "../media-type";

const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

describe("mediaTypeOf: the media type of an attachment", () => {
  it("takes the media type the options give, before anything else", () => {
    expect(mediaTypeOf("shot.png", bytes, { mediaType: "image/webp" })).toBe("image/webp");
    expect(mediaTypeOf("report", "text", { mediaType: "text/markdown" })).toBe("text/markdown");
    expect(mediaTypeOf("data", { a: 1 }, { mediaType: "application/x-ndjson" })).toBe("application/x-ndjson");
  });

  it("takes the media type of a known extension in the name, for text and bytes", () => {
    expect(mediaTypeOf("shot.png", bytes)).toBe("image/png");
    expect(mediaTypeOf("photo.jpg", bytes)).toBe("image/jpeg");
    expect(mediaTypeOf("photo.jpeg", bytes)).toBe("image/jpeg");
    expect(mediaTypeOf("anim.gif", bytes)).toBe("image/gif");
    expect(mediaTypeOf("hero.webp", bytes)).toBe("image/webp");
    expect(mediaTypeOf("icon.svg", bytes)).toBe("image/svg+xml");
    expect(mediaTypeOf("invoice.pdf", bytes)).toBe("application/pdf");
    expect(mediaTypeOf("order.json", '{"a":1}')).toBe("application/json");
    expect(mediaTypeOf("page.html", "<p>hi</p>")).toBe("text/html");
    expect(mediaTypeOf("feed.xml", "<feed/>")).toBe("application/xml");
    expect(mediaTypeOf("rows.csv", "a,b")).toBe("text/csv");
    expect(mediaTypeOf("notes.txt", "hi")).toBe("text/plain");
    expect(mediaTypeOf("run.log", "hi")).toBe("text/plain");
    expect(mediaTypeOf("bundle.zip", bytes)).toBe("application/zip");
  });

  it("reads the extension without regard to case, and from the last segment only", () => {
    expect(mediaTypeOf("SHOT.PNG", bytes)).toBe("image/png");
    expect(mediaTypeOf("failure-12.png", bytes)).toBe("image/png");
    expect(mediaTypeOf("order 1.2.json", "{}")).toBe("application/json");
  });

  it("falls back to what the data is for an unknown extension, or none", () => {
    expect(mediaTypeOf("archive.tar.gz", bytes)).toBe("application/octet-stream");
    expect(mediaTypeOf("README", "hi")).toBe("text/plain");
    expect(mediaTypeOf("greeting", "hello")).toBe("text/plain");
    expect(mediaTypeOf("bytes", bytes)).toBe("application/octet-stream");
    expect(mediaTypeOf("photo.bmp", bytes)).toBe("application/octet-stream");
  });

  it("is JSON for data that is an object, a number or null, whatever the name says", () => {
    expect(mediaTypeOf("shot.png", { a: 1 })).toBe("application/json");
    expect(mediaTypeOf("order.txt", 42)).toBe("application/json");
    expect(mediaTypeOf("nothing.png", null)).toBe("application/json");
  });

  it("ignores a dot in a folder part of the name", () => {
    expect(mediaTypeOf("v1.2/readme", "hi")).toBe("text/plain");
    expect(mediaTypeOf("v1.2/shot.png", bytes)).toBe("image/png");
  });
});
