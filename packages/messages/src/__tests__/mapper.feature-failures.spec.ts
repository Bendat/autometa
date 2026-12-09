import { clearSecrets, registerSecrets } from "@autometa/env";
import { afterEach, describe, expect, it } from "vitest";
import type { Envelope } from "@cucumber/messages";

import { FEATURE_FAILURE_MEDIA_TYPE } from "../index.js";
import { kindsOf, mapRun } from "./fixtures.js";

const URI = "groups/api/login.feature";
const SOURCE = `Feature: Signing in
  Scenario: A member signs in
    Given the sign-in page is open
`;

class NoStepsEnvironmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoStepsEnvironmentError";
  }
}

const run = (failures: Parameters<typeof mapRun>[0]["featureFailures"], mapper = {}): Envelope[] =>
  mapRun({ sources: { [URI]: SOURCE }, events: [], featureFailures: failures, mapper });

describe("a feature that failed before its scenarios ran (D-63, issue 617)", () => {
  const failures = [
    {
      uri: URI,
      code: "AM2112",
      node: "api",
      error: new NoStepsEnvironmentError('AM2112: Autometa could not find a steps environment for this feature (node "api").'),
    },
  ];

  it("is a failed BEFORE_TEST_RUN hook between testRunStarted and testRunFinished, after the feature's own messages", () => {
    const envelopes = run(failures);
    expect(kindsOf(envelopes)).toEqual([
      "meta",
      "source",
      "gherkinDocument",
      "pickle",
      "hook",
      "testRunStarted",
      "testRunHookStarted",
      "attachment",
      "testRunHookFinished",
      "testRunFinished",
    ]);
    const hook = envelopes.find((e) => e.hook)?.hook;
    expect(hook).toMatchObject({ type: "BEFORE_TEST_RUN", name: `Feature could not run: ${URI}`, sourceReference: { uri: URI } });
    const started = envelopes.find((e) => e.testRunHookStarted)?.testRunHookStarted;
    expect(started?.hookId).toBe(hook?.id);
    expect(started?.testRunStartedId).toBe(envelopes.find((e) => e.testRunStarted)?.testRunStarted?.id);
    const finished = envelopes.find((e) => e.testRunHookFinished)?.testRunHookFinished;
    expect(finished?.testRunHookStartedId).toBe(started?.id);
    expect(finished?.result).toMatchObject({
      status: "FAILED",
      exception: { type: "NoStepsEnvironmentError", message: expect.stringContaining("AM2112") },
    });
    expect(finished?.result.message).toContain("AM2112");
  });

  it("invents no test case: the failed feature has no testCase and no testCaseStarted", () => {
    const kinds = kindsOf(run(failures));
    expect(kinds).not.toContain("testCase");
    expect(kinds).not.toContain("testCaseStarted");
    expect(kinds).not.toContain("testCaseFinished");
  });

  it("attaches a feature-failure record to the hook, with the code, the uri and the node", () => {
    const envelopes = run(failures);
    const attachment = envelopes.find((e) => e.attachment)?.attachment;
    expect(attachment?.mediaType).toBe(FEATURE_FAILURE_MEDIA_TYPE);
    expect(attachment?.testRunHookStartedId).toBe(envelopes.find((e) => e.testRunHookStarted)?.testRunHookStarted?.id);
    expect(attachment?.testCaseStartedId).toBeUndefined();
    expect(JSON.parse(attachment?.body ?? "{}")).toEqual({
      version: 1,
      uri: URI,
      code: "AM2112",
      node: "api",
      message: expect.stringContaining("AM2112"),
    });
  });

  it("writes the feature even when it was not preloaded, and a failure without a code or node", () => {
    const envelopes = mapRun({
      sources: { [URI]: SOURCE },
      events: [],
      preload: false,
      featureFailures: [{ uri: URI, error: "boom" }],
    });
    expect(kindsOf(envelopes).slice(0, 4)).toEqual(["meta", "source", "gherkinDocument", "pickle"]);
    const record = JSON.parse(envelopes.find((e) => e.attachment)?.attachment?.body ?? "{}") as Record<string, unknown>;
    expect(record).toEqual({ version: 1, uri: URI, message: "boom" });
    expect(envelopes.find((e) => e.testRunHookFinished)?.testRunHookFinished?.result.status).toBe("FAILED");
  });

  it("writes one hook per failed feature, in the order given", () => {
    const envelopes = run([...failures, { uri: "groups/web/home.feature", error: new Error("second") }]);
    const names = envelopes.flatMap((e) => (e.hook ? [e.hook.name] : []));
    expect(names).toEqual([`Feature could not run: ${URI}`, "Feature could not run: groups/web/home.feature"]);
    expect(envelopes.filter((e) => e.testRunHookFinished)).toHaveLength(2);
  });

  afterEach(() => clearSecrets());

  it("masks secrets in the message, the exception and the record", () => {
    registerSecrets({ SERVICE_TOKEN: "SECRET-TOKEN" });
    const envelopes = run([{ uri: URI, error: new Error("token SECRET-TOKEN was rejected") }]);
    expect(JSON.stringify(envelopes)).not.toContain("SECRET-TOKEN");
    expect(JSON.stringify(envelopes)).toContain("token ‹SERVICE_TOKEN› was rejected");
  });
});
