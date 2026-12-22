import { IdGenerator } from "@cucumber/messages";
import { resetEventBus } from "@autometa/events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MemorySink, startMessagesFormatter, type EnvelopeSink } from "../index.js";
import { codeFrameLines } from "../terminal/code-frame.js";
import { META } from "./fixtures.js";

/** A sink that writes the head of the stream and then fails, as a full disk does. */
const failingSink = (path: string | undefined, failure: unknown): EnvelopeSink => {
  let writes = 0;
  return {
    ...(path !== undefined ? { path } : {}),
    write() {
      writes += 1;
      if (writes > 1) {
        throw failure;
      }
    },
    close() {
      throw failure;
    },
  };
};

describe("a Messages stream that cannot be written", () => {
  beforeEach(() => resetEventBus());
  afterEach(() => {
    resetEventBus();
    vi.restoreAllMocks();
  });

  const start = (sink: EnvelopeSink, onWarning?: (message: string) => void) =>
    startMessagesFormatter({
      sink,
      meta: META,
      readSource: () => undefined,
      newId: IdGenerator.incrementing(),
      ...(onWarning ? { onWarning } : {}),
    });

  it("warns with the file's name, and does not throw, when its end cannot be written", () => {
    const warnings: string[] = [];
    start(failingSink("run.ndjson", new Error("disk full")), (message) => warnings.push(message)).finish({
      success: false,
      message: "one scenario failed",
    });

    expect(warnings).toEqual([
      expect.stringContaining('AM3106: Could not write the end of the Messages stream "run.ndjson": disk full'),
      expect.stringContaining('AM3106: Could not close the Messages file "run.ndjson": disk full'),
    ]);
  });

  it("warns once about what a worker sent, and writes no more of it", () => {
    const warnings: string[] = [];
    const formatter = start(failingSink(undefined, "no space"), (message) => warnings.push(message));

    formatter.append([{ testRunHookStarted: {} } as never]);
    formatter.append([{ testRunHookStarted: {} } as never]);
    formatter.workerEnded({ workerId: "1", error: new Error("gone") });

    expect(warnings).toEqual([
      expect.stringContaining("Could not write what a worker sent to the Messages stream: no space"),
    ]);
  });

  it("warns when what a lost worker left out cannot be written", () => {
    const warnings: string[] = [];
    const formatter = start(failingSink(undefined, new Error("closed")), (message) => warnings.push(message));

    formatter.workerEnded({ workerId: "1", error: new Error("gone") });

    expect(warnings).toEqual([expect.stringContaining("Could not write what a worker that ended left out")]);
  });

  it("warns on the process when no handler is given", () => {
    const emitted = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);

    start(failingSink(undefined, new Error("disk full"))).finish({ success: true });

    expect(emitted).toHaveBeenCalledWith(expect.stringContaining("disk full"), { code: "AM3106" });
  });

  it("ignores what arrives after the run has finished", () => {
    const sink = new MemorySink();
    const formatter = start(sink);
    formatter.finish({ success: true });
    const written = sink.envelopes.length;

    formatter.append([{ testRunHookStarted: {} } as never]);
    formatter.workerEnded({ workerId: "1", error: new Error("gone") });

    expect(sink.envelopes).toHaveLength(written);
  });
});

describe("the source lines around a position", () => {
  const source = "one\ntwo\nthree";

  it("marks the line, with a caret under the column when there is one", () => {
    expect(codeFrameLines(source, 2, 2).join("\n")).toMatch(/> 2 \| two\n.*\^/u);
    expect(codeFrameLines(source, 2, undefined).join("\n")).not.toContain("^");
  });

  it("is empty for a line the source does not have", () => {
    expect(codeFrameLines(source, 0, 1)).toEqual([]);
    expect(codeFrameLines(source, 4, 1)).toEqual([]);
  });
});
