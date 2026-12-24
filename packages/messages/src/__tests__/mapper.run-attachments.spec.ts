import { IdGenerator } from "@cucumber/messages";
import { describe, expect, it } from "vitest";

import { LOAD_SUMMARY_MEDIA_TYPE, MessagesMapper, type RecordAttachment } from "../index.js";
import { META } from "./fixtures.js";
import { problemsIn } from "./stream-checks.js";

/** A record of the run as a whole (the load summary, PF30) is attached to the test run, right before it finishes. */
describe("run-level attachments at the finish", () => {
  const summary: RecordAttachment = { mediaType: LOAD_SUMMARY_MEDIA_TYPE, body: '{"version":1,"environment":"load"}' };

  it("writes each, on the test run, after the scenarios and right before testRunFinished", () => {
    const mapper = new MessagesMapper({ readSource: () => undefined, newId: IdGenerator.incrementing(), testRunId: "run-1" });
    const envelopes = [
      ...mapper.start({ timestamp: 1_700_000_000_000, meta: META, environment: "load" }),
      ...mapper.finish({ timestamp: 1_700_000_001_000, success: false, attachments: [summary] }),
    ];
    const last = envelopes.slice(-2);
    expect(last[0]?.attachment).toMatchObject({
      mediaType: LOAD_SUMMARY_MEDIA_TYPE,
      body: summary.body,
      contentEncoding: "IDENTITY",
      testRunStartedId: "run-1",
      timestamp: { seconds: 1_700_000_001 },
    });
    expect(last[0]?.attachment?.testCaseStartedId).toBeUndefined();
    expect(last[1]?.testRunFinished).toMatchObject({ success: false, testRunStartedId: "run-1" });
    expect(problemsIn(envelopes)).toEqual([]);
  });

  it("writes none when there are none, and nothing at a second finish", () => {
    const mapper = new MessagesMapper({ readSource: () => undefined, newId: IdGenerator.incrementing() });
    mapper.start({ timestamp: 1, meta: META });
    expect(mapper.finish({ timestamp: 2, success: true }).map((envelope) => Object.keys(envelope)[0])).toEqual(["testRunFinished"]);
    expect(mapper.finish({ timestamp: 3, success: true, attachments: [summary] })).toEqual([]);
  });
});
