/**
 * Cuts a recorded stream into the streams of a sharded run: each shard holds the features it was given, with a run id and
 * a clock of its own, and every shard repeats the definitions, as separate `autometa run` processes write them.
 */
import { runAttachment } from "@autometa/messages";
import { AttachmentContentEncoding, type Envelope } from "@cucumber/messages";

export interface ShardOptions {
  /** The feature files this shard ran. */
  readonly uris: readonly string[];
  /** `testRunStarted.id`. */
  readonly id: string;
  /** Seconds the shard's clock is later than the recorded run's. */
  readonly later?: number;
  /** Writes the run-level hooks of the recorded run. */
  readonly runHooks?: boolean;
}

export function shardOf(
  envelopes: readonly Envelope[],
  { uris, id, later = 0, runHooks = false }: ShardOptions
): Envelope[] {
  const wanted = new Set(uris);
  const pickles = new Set<string>();
  const testCases = new Set<string>();
  const attempts = new Set<string>();
  const kept = envelopes.filter((envelope) => {
    if (envelope.source) return wanted.has(envelope.source.uri);
    if (envelope.gherkinDocument) return wanted.has(envelope.gherkinDocument.uri ?? "");
    if (envelope.pickle) {
      if (!wanted.has(envelope.pickle.uri)) return false;
      pickles.add(envelope.pickle.id);
      return true;
    }
    if (envelope.testCase) {
      if (!pickles.has(envelope.testCase.pickleId)) return false;
      testCases.add(envelope.testCase.id);
      return true;
    }
    if (envelope.testCaseStarted) {
      if (!testCases.has(envelope.testCaseStarted.testCaseId)) return false;
      attempts.add(envelope.testCaseStarted.id);
      return true;
    }
    const of =
      envelope.testStepStarted?.testCaseStartedId ??
      envelope.testStepFinished?.testCaseStartedId ??
      envelope.testCaseFinished?.testCaseStartedId ??
      envelope.attachment?.testCaseStartedId;
    if (of !== undefined) return attempts.has(of);
    if (envelope.testRunHookStarted || envelope.testRunHookFinished) return runHooks;
    if (envelope.attachment) return runHooks;
    return true;
  });
  return kept.map((envelope) => {
    const copy = JSON.parse(JSON.stringify(envelope)) as Envelope;
    const move = (at: { seconds: number } | undefined): void => {
      if (at) at.seconds = Number(at.seconds) + later;
    };
    if (copy.testRunStarted) copy.testRunStarted.id = id;
    if (copy.testRunFinished) copy.testRunFinished.testRunStartedId = id;
    move(copy.testRunStarted?.timestamp);
    move(copy.testRunFinished?.timestamp);
    move(copy.testCaseStarted?.timestamp);
    move(copy.testCaseFinished?.timestamp);
    return copy;
  });
}

/**
 * The stream as a standalone run in this environment writes it: the run record on `testRunStarted`. Without a name the
 * stream is left as it was, as a stream written before the record was.
 */
export function inEnvironment(
  envelopes: readonly Envelope[],
  environment: string | undefined,
  traceLink?: string
): Envelope[] {
  if (environment === undefined) {
    return [...envelopes];
  }
  return envelopes.flatMap((envelope): Envelope[] =>
    envelope.testRunStarted
      ? [
          envelope,
          {
            attachment: {
              ...runAttachment({ version: 1, environment, ...(traceLink === undefined ? {} : { traceLink }) }),
              contentEncoding: AttachmentContentEncoding.IDENTITY,
              testRunStartedId: envelope.testRunStarted.id ?? "",
            },
          },
        ]
      : [envelope]
  );
}

export const urisOf = (envelopes: readonly Envelope[]): string[] => [
  ...new Set(envelopes.flatMap((envelope) => (envelope.pickle ? [envelope.pickle.uri] : []))),
];
