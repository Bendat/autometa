import { describe, expect, it, vi } from "vitest";

import { redactWrites, type OutputStream } from "./redact-output";

const mask = (text: string): string => text.split("s3cret-token").join("********");

const fakeStream = (): OutputStream & { readonly written: string[] } => {
  const written: string[] = [];
  return {
    written,
    write(chunk: string | Uint8Array, ...rest: unknown[]): boolean {
      written.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      (rest.find((entry) => typeof entry === "function") as (() => void) | undefined)?.();
      return true;
    },
  };
};

describe("redactWrites: a worker masks its own output before it leaves the process (D-147 item 7)", () => {
  it("masks a secret in a line, and leaves the rest of the line alone", () => {
    const stream = fakeStream();
    redactWrites(stream, mask);
    stream.write("calling with s3cret-token now\n");
    expect(stream.written.join("")).toBe("calling with ******** now\n");
  });

  it("masks a secret in each line of one write, and keeps line ends as they were", () => {
    const stream = fakeStream();
    redactWrites(stream, mask);
    stream.write("one s3cret-token\r\ntwo\nthree s3cret-token\n");
    expect(stream.written.join("")).toBe("one ********\r\ntwo\nthree ********\n");
  });

  it("holds a line that is not finished, so a secret written in two pieces is still masked", () => {
    const stream = fakeStream();
    redactWrites(stream, mask);
    stream.write("token is s3cret");
    expect(stream.written).toEqual([]);
    stream.write("-token\n");
    expect(stream.written.join("")).toBe("token is ********\n");
  });

  it("writes a held line when it is flushed, masked", () => {
    const stream = fakeStream();
    const output = redactWrites(stream, mask);
    stream.write("no newline s3cret-token");
    output.flush();
    expect(stream.written.join("")).toBe("no newline ********");
    output.flush();
    expect(stream.written.join("")).toBe("no newline ********");
  });

  it("keeps a character whose bytes arrive in two chunks whole", () => {
    const stream = fakeStream();
    redactWrites(stream, mask);
    const bytes = Buffer.from("café s3cret-token\n", "utf8");
    stream.write(bytes.subarray(0, 4));
    stream.write(bytes.subarray(4));
    expect(stream.written.join("")).toBe("café ********\n");
  });

  it("reads a string in the encoding it was written with", () => {
    const stream = fakeStream();
    redactWrites(stream, mask);
    stream.write(Buffer.from("s3cret-token\n", "utf8").toString("base64"), "base64");
    expect(stream.written.join("")).toBe("********\n");
  });

  it("calls the callback of a write, also when the write held everything back", async () => {
    const stream = fakeStream();
    redactWrites(stream, mask);
    const finished = vi.fn();
    stream.write("whole line\n", finished);
    expect(finished).toHaveBeenCalledTimes(1);
    const held = vi.fn();
    stream.write("half a line", "utf8", held);
    await Promise.resolve();
    expect(held).toHaveBeenCalledTimes(1);
  });

  it("stops masking, and gives the stream back, when it is restored; a held line is written first", () => {
    const stream = fakeStream();
    const original = stream.write;
    const output = redactWrites(stream, mask);
    expect(stream.write).not.toBe(original);
    stream.write("held s3cret-token");
    output.restore();
    expect(stream.write).toBe(original);
    expect(stream.written.join("")).toBe("held ********");
    stream.write("later s3cret-token\n");
    expect(stream.written.at(-1)).toBe("later s3cret-token\n");
  });

  it("writes nothing for an empty write", () => {
    const stream = fakeStream();
    redactWrites(stream, mask);
    stream.write("");
    expect(stream.written).toEqual([]);
  });
});
