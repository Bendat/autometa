import { IdGenerator } from "@cucumber/messages";
import { describe, expect, it } from "vitest";

import { MemorySink, startMessagesFormatter } from "../index.js";
import { META } from "./fixtures.js";

/**
 * The id of `testRunStarted` is the run's id when the caller has one (U1): the id a suite reads as `run.id`, so what a run
 * wrote can be found in the stream and the stream in what the run wrote.
 */
describe("the id of testRunStarted", () => {
  const start = (testRunId?: string) => {
    const sink = new MemorySink();
    const formatter = startMessagesFormatter({
      sink,
      meta: META,
      readSource: () => undefined,
      newId: IdGenerator.incrementing(),
      now: () => 1_700_000_000_000,
      ...(testRunId !== undefined ? { testRunId } : {}),
    });
    return { sink, formatter };
  };
  const startedId = (sink: MemorySink): string | undefined =>
    sink.envelopes.flatMap((envelope) => (envelope.testRunStarted ? [envelope.testRunStarted.id] : []))[0];

  it("is the run id it is given", () => {
    const { sink, formatter } = start("k3f9a1b7c2d0e");
    expect(startedId(sink)).toBe("k3f9a1b7c2d0e");
    expect(formatter.workerContext().testRunStartedId).toBe("k3f9a1b7c2d0e");
  });

  it("is one the stream made without one, as it was", () => {
    const { sink } = start();
    expect(startedId(sink)).toBe("0");
  });
});
