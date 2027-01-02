// The café run with its When step made to poll: what the Timeline's and the Steps tab's specs of repeated requests share.
import type { Envelope } from "@cucumber/messages";

import { fixtureEnvelopes, fixtureRun, scenarioNamed } from "./helpers.js";

export const RUN = "cafe-run";
export const NAME = "A second service as a named fixture shares the ledger";
export const SCENARIO = scenarioNamed(fixtureRun(`${RUN}.ndjson`), NAME);

export function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error("expected a value");
  return value;
}

export const T0 = 1_800_000_000_000;
export const stamp = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1e6 });

/** The test case of the scenario as recorded: its attempt's id and the ids of its test steps, in order. */
export function attemptOf(envelopes: readonly Envelope[], name: string) {
  const pickle = must(envelopes.find((e) => e.pickle?.name === name)?.pickle);
  const testCase = must(envelopes.find((e) => e.testCase?.pickleId === pickle.id)?.testCase);
  const started = must(envelopes.find((e) => e.testCaseStarted?.testCaseId === testCase.id)?.testCaseStarted);
  return { id: started.id, steps: testCase.testSteps.map((step) => step.id) };
}

/**
 * The scenario given round times, so a position reads as its percentage of 100 ms. Its test steps are three set-up
 * hooks, a When with two HTTP calls (15–30 ms and 35–55 ms), two Thens and two tear-down hooks.
 */
export function retimed(): Envelope[] {
  const envelopes = fixtureEnvelopes(`${RUN}.ndjson`);
  const { id, steps } = attemptOf(envelopes, NAME);
  const times: [number, number][] = [[0, 1], [1, 1], [2, 1], [10, 50], [60, 10], [70, 10], [80, 5], [90, 10]];
  const calls = [[30, 15], [55, 20]];
  let call = 0;
  return envelopes.map((envelope): Envelope => {
    const { testCaseStarted, testStepStarted, testStepFinished, testCaseFinished, attachment } = envelope;
    if (testCaseStarted?.id === id) return { testCaseStarted: { ...testCaseStarted, timestamp: stamp(T0) } };
    if (testCaseFinished?.testCaseStartedId === id) return { testCaseFinished: { ...testCaseFinished, timestamp: stamp(T0 + 100) } };
    if (testStepStarted?.testCaseStartedId === id) {
      const [at] = must(times[steps.indexOf(testStepStarted.testStepId)]);
      return { testStepStarted: { ...testStepStarted, timestamp: stamp(T0 + at) } };
    }
    if (testStepFinished?.testCaseStartedId === id) {
      const [at, for_] = must(times[steps.indexOf(testStepFinished.testStepId)]);
      return {
        testStepFinished: {
          ...testStepFinished,
          timestamp: stamp(T0 + at + for_),
          testStepResult: { ...testStepFinished.testStepResult, duration: stamp(for_) },
        },
      };
    }
    if (attachment?.testCaseStartedId === id && attachment.mediaType.includes("http-exchange")) {
      const [end, durationMs] = must(calls[call++]);
      const body = JSON.stringify({ ...JSON.parse(attachment.body), durationMs });
      return { attachment: { ...attachment, body, timestamp: stamp(T0 + must(end)) } };
    }
    return envelope;
  });
}

export interface Call {
  end: number;
  durationMs: number;
  method: string;
  template: string | undefined;
  status: number;
  /** The exchange's text, attached after its record, as `@autometa/http` does. */
  transcript?: string;
  /** What the step attached once this call was made, before the next. */
  then?: { mediaType: string; body: string };
}

export const call = (end: number, durationMs: number, more: Partial<Call> = {}): Call => ({
  end,
  durationMs,
  method: "GET",
  template: "/orders/{id}",
  status: 200,
  ...more,
});

/** The retimed scenario, its When step having made these calls in place of its own two. */
export function withCalls(calls: readonly Call[]): Envelope[] {
  const envelopes = retimed();
  const { id, steps } = attemptOf(envelopes, NAME);
  const own = (envelope: Envelope): boolean =>
    envelope.attachment?.testCaseStartedId === id && envelope.attachment.testStepId === steps[3];
  const record = must(envelopes.find((e) => own(e) && e.attachment?.mediaType.includes("http-exchange"))?.attachment);
  const made = calls.flatMap(({ end, durationMs, method, template, status, transcript, then }): Envelope[] => {
    const body = JSON.stringify({ ...JSON.parse(record.body), method, template, status, durationMs });
    const attached = (more: Partial<typeof record>): Envelope => ({
      attachment: { ...record, timestamp: stamp(T0 + end), ...more },
    });
    return [
      attached({ body }),
      ...(transcript === undefined
        ? []
        : [attached({ mediaType: "text/plain", fileName: `${method} ${transcript} ${status}`, body: `> ${transcript}` })]),
      ...(then ? [attached(then)] : []),
    ];
  });
  const kept = envelopes.filter((envelope) => !own(envelope));
  const at = kept.findIndex((e) => e.testStepFinished?.testCaseStartedId === id && e.testStepFinished.testStepId === steps[3]);
  return [...kept.slice(0, at), ...made, ...kept.slice(at)];
}

/** Forty polls, a millisecond apart from 10 ms into the scenario; the 21st is the slowest, at 3 ms. */
export const polls = (status: (at: number) => number = () => 200): Call[] =>
  Array.from({ length: 40 }, (_, at) => call(11 + at, at === 20 ? 3 : 1, { status: status(at) }));

export const WHEN = "When I ask the cafe for a latte and the loyalty service for the card of Maya";
