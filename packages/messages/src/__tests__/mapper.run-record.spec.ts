import { IdGenerator, type Envelope } from "@cucumber/messages";
import { resetEventBus } from "@autometa/events";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MemorySink, RECORD_SCHEMAS, RUN_MEDIA_TYPE, startMessagesFormatter } from "../index.js";
import { validateRecord } from "../testing/index.js";
import { META } from "./fixtures.js";
import { problemsIn } from "./stream-checks.js";

/**
 * The run record (D-200): Cucumber's `meta` has nowhere for the environment a run used, so it travels as an Autometa
 * attachment tied to `testRunStarted`.
 */
describe("the run record", () => {
  beforeEach(() => resetEventBus());
  afterEach(() => resetEventBus());

  const written = (environment?: string, cli?: string, traceLink?: string): readonly Envelope[] => {
    const sink = new MemorySink();
    const formatter = startMessagesFormatter({
      sink,
      meta: META,
      readSource: () => undefined,
      newId: IdGenerator.incrementing(),
      now: () => 1_700_000_000_000,
      testRunId: "k3f9a1b7c2d0e",
      ...(environment !== undefined ? { environment } : {}),
      ...(cli !== undefined ? { cli } : {}),
      ...(traceLink !== undefined ? { traceLink } : {}),
    });
    formatter.finish({ success: true });
    return sink.envelopes;
  };
  const records = (envelopes: readonly Envelope[]) =>
    envelopes.flatMap((envelope) =>
      envelope.attachment?.mediaType === RUN_MEDIA_TYPE ? [envelope.attachment] : []
    );

  it("names the environment, on an attachment of the test run, right after testRunStarted", () => {
    const envelopes = written("component");
    const [record, ...others] = records(envelopes);
    expect(others).toEqual([]);
    expect(RUN_MEDIA_TYPE).toBe("application/vnd.autometa.run+json");
    expect(record).toMatchObject({
      testRunStartedId: "k3f9a1b7c2d0e",
      contentEncoding: "IDENTITY",
      timestamp: { seconds: 1_700_000_000, nanos: 0 },
    });
    expect(record?.testCaseStartedId).toBeUndefined();
    expect(JSON.parse(record?.body ?? "")).toEqual({ version: 1, environment: "component" });
    expect(validateRecord(RECORD_SCHEMAS[RUN_MEDIA_TYPE]!, JSON.parse(record?.body ?? ""))).toEqual([]);
    const started = envelopes.findIndex((envelope) => envelope.testRunStarted);
    expect(envelopes[started + 1]?.attachment?.mediaType).toBe(RUN_MEDIA_TYPE);
    expect(problemsIn(envelopes)).toEqual([]);
  });

  it("names the CLI's version when the host gives it, beside the release that meta names", () => {
    const [record] = records(written("component", "1.0.0-rc.4"));
    const body = JSON.parse(record?.body ?? "") as unknown;
    expect(body).toEqual({ version: 1, environment: "component", cli: "1.0.0-rc.4" });
    expect(validateRecord(RECORD_SCHEMAS[RUN_MEDIA_TYPE]!, body)).toEqual([]);
  });

  it("names the config's trace link when there is one", () => {
    const traceLink = "https://traces.example/trace/{traceId}";
    const [record] = records(written("component", undefined, traceLink));
    const body = JSON.parse(record?.body ?? "") as unknown;
    expect(body).toEqual({ version: 1, environment: "component", traceLink });
    expect(validateRecord(RECORD_SCHEMAS[RUN_MEDIA_TYPE]!, body)).toEqual([]);
  });

  it("is not written by a host that names no environment", () => {
    expect(records(written())).toEqual([]);
  });
});
