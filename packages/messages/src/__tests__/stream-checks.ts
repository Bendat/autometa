import type { Envelope } from "@cucumber/messages";

/**
 * What a reader of a Messages stream relies on (the Cucumber Messages specification, and what `@cucumber/query` and the
 * HTML formatter assume): every id a message points at was written by an earlier message, an id is written once, a test
 * case that started also finished, and `testRunFinished` is the last message, written once. A stream that several processes
 * wrote must pass it whatever the order their batches arrived in.
 */
export function problemsIn(envelopes: readonly Envelope[]): string[] {
  const problems: string[] = [];
  const written = new Map<string, Set<string>>();
  const define = (kind: string, id: string | undefined, where: string): void => {
    if (id === undefined) {
      problems.push(`${where}: has no id`);
      return;
    }
    const known = written.get(kind) ?? new Set<string>();
    if (known.has(id)) {
      problems.push(`${where}: ${kind} ${id} is written twice`);
    }
    known.add(id);
    written.set(kind, known);
  };
  const need = (kind: string, id: string | undefined, where: string): void => {
    if (id !== undefined && !(written.get(kind)?.has(id) ?? false)) {
      problems.push(`${where}: ${kind} ${id} is not written before it is used`);
    }
  };

  const started = new Set<string>();
  const finished = new Set<string>();
  let runFinished = 0;
  envelopes.forEach((envelope, position) => {
    const at = `#${position}`;
    if (runFinished > 0) {
      problems.push(`${at}: written after testRunFinished`);
    }
    if (envelope.source) {
      define("source", envelope.source.uri, `${at} source`);
    }
    if (envelope.gherkinDocument) {
      define("gherkinDocument", envelope.gherkinDocument.uri, `${at} gherkinDocument`);
    }
    if (envelope.pickle) {
      define("pickle", envelope.pickle.id, `${at} pickle`);
      for (const step of envelope.pickle.steps) {
        define("pickleStep", step.id, `${at} pickle step`);
      }
    }
    if (envelope.stepDefinition) {
      define("stepDefinition", envelope.stepDefinition.id, `${at} stepDefinition`);
    }
    if (envelope.hook) {
      define("hook", envelope.hook.id, `${at} hook`);
    }
    if (envelope.testRunStarted) {
      define("testRunStarted", envelope.testRunStarted.id, `${at} testRunStarted`);
    }
    if (envelope.testCase) {
      const { testCase } = envelope;
      define("testCase", testCase.id, `${at} testCase`);
      need("pickle", testCase.pickleId, `${at} testCase`);
      need("testRunStarted", testCase.testRunStartedId, `${at} testCase`);
      for (const step of testCase.testSteps) {
        define("testStep", step.id, `${at} test step`);
        need("pickleStep", step.pickleStepId, `${at} test step`);
        need("hook", step.hookId, `${at} test step`);
        for (const definition of step.stepDefinitionIds ?? []) {
          need("stepDefinition", definition, `${at} test step`);
        }
      }
    }
    if (envelope.testCaseStarted) {
      const { testCaseStarted } = envelope;
      define("testCaseStarted", testCaseStarted.id, `${at} testCaseStarted`);
      need("testCase", testCaseStarted.testCaseId, `${at} testCaseStarted`);
      started.add(testCaseStarted.id);
    }
    if (envelope.testStepStarted) {
      need("testCaseStarted", envelope.testStepStarted.testCaseStartedId, `${at} testStepStarted`);
      need("testStep", envelope.testStepStarted.testStepId, `${at} testStepStarted`);
    }
    if (envelope.testStepFinished) {
      need("testCaseStarted", envelope.testStepFinished.testCaseStartedId, `${at} testStepFinished`);
      need("testStep", envelope.testStepFinished.testStepId, `${at} testStepFinished`);
    }
    if (envelope.testCaseFinished) {
      need("testCaseStarted", envelope.testCaseFinished.testCaseStartedId, `${at} testCaseFinished`);
      finished.add(envelope.testCaseFinished.testCaseStartedId);
    }
    if (envelope.testRunHookStarted) {
      const hook = envelope.testRunHookStarted;
      define("testRunHookStarted", hook.id, `${at} testRunHookStarted`);
      need("hook", hook.hookId, `${at} testRunHookStarted`);
      need("testRunStarted", hook.testRunStartedId, `${at} testRunHookStarted`);
    }
    if (envelope.testRunHookFinished) {
      need("testRunHookStarted", envelope.testRunHookFinished.testRunHookStartedId, `${at} testRunHookFinished`);
    }
    if (envelope.attachment) {
      const { attachment } = envelope;
      need("testCaseStarted", attachment.testCaseStartedId, `${at} attachment`);
      need("testStep", attachment.testStepId, `${at} attachment`);
      need("testRunHookStarted", attachment.testRunHookStartedId, `${at} attachment`);
    }
    if (envelope.testRunFinished) {
      runFinished += 1;
      need("testRunStarted", envelope.testRunFinished.testRunStartedId, `${at} testRunFinished`);
    }
  });
  for (const id of started) {
    if (!finished.has(id)) {
      problems.push(`testCaseStarted ${id} never finishes`);
    }
  }
  if (runFinished !== 1) {
    problems.push(`testRunFinished is written ${runFinished} times`);
  }
  return problems;
}

/** What a test case ran and how it ended, by pickle name: the part of a stream that does not depend on ids or order. */
export interface CaseSummary {
  readonly uri: string;
  readonly name: string;
  readonly attempt: number;
  readonly willBeRetried: boolean;
  /** One entry for each test step: what it is (a hook's name, a pickle step's text) and its status. */
  readonly steps: readonly string[];
  readonly workerId: string | undefined;
}

/** The test cases of a stream, sorted by file and name, with ids resolved to names so two streams can be compared. */
export function casesOf(envelopes: readonly Envelope[]): CaseSummary[] {
  const pickles = new Map<string, { uri: string; name: string; steps: Map<string, string> }>();
  const hooks = new Map<string, string>();
  const cases = new Map<string, { pickleId: string; steps: Map<string, string> }>();
  const started = new Map<string, { testCaseId: string; attempt: number; workerId: string | undefined }>();
  const results = new Map<string, string[]>();
  const retried = new Map<string, boolean>();
  for (const envelope of envelopes) {
    if (envelope.pickle) {
      pickles.set(envelope.pickle.id, {
        uri: envelope.pickle.uri,
        name: envelope.pickle.name,
        steps: new Map(envelope.pickle.steps.map((step) => [step.id, step.text])),
      });
    }
    if (envelope.hook) {
      hooks.set(envelope.hook.id, envelope.hook.name ?? envelope.hook.type ?? "hook");
    }
    if (envelope.testCase) {
      cases.set(envelope.testCase.id, {
        pickleId: envelope.testCase.pickleId,
        steps: new Map(
          envelope.testCase.testSteps.map((step) => [
            step.id,
            step.hookId !== undefined
              ? `hook ${hooks.get(step.hookId) ?? step.hookId}`
              : `step ${pickles.get(envelope.testCase?.pickleId ?? "")?.steps.get(step.pickleStepId ?? "") ?? "?"}`,
          ])
        ),
      });
    }
    if (envelope.testCaseStarted) {
      started.set(envelope.testCaseStarted.id, {
        testCaseId: envelope.testCaseStarted.testCaseId,
        attempt: envelope.testCaseStarted.attempt,
        workerId: envelope.testCaseStarted.workerId,
      });
    }
    if (envelope.testStepFinished) {
      const { testCaseStartedId, testStepId, testStepResult } = envelope.testStepFinished;
      const testCase = cases.get(started.get(testCaseStartedId)?.testCaseId ?? "");
      const list = results.get(testCaseStartedId) ?? [];
      list.push(`${testCase?.steps.get(testStepId) ?? testStepId}: ${testStepResult.status}`);
      results.set(testCaseStartedId, list);
    }
    if (envelope.testCaseFinished) {
      retried.set(envelope.testCaseFinished.testCaseStartedId, envelope.testCaseFinished.willBeRetried);
    }
  }
  const out: CaseSummary[] = [];
  for (const [id, run] of started) {
    const pickle = pickles.get(cases.get(run.testCaseId)?.pickleId ?? "");
    out.push({
      uri: pickle?.uri ?? "?",
      name: pickle?.name ?? "?",
      attempt: run.attempt,
      willBeRetried: retried.get(id) ?? false,
      steps: results.get(id) ?? [],
      workerId: run.workerId,
    });
  }
  return out.sort((a, b) => `${a.uri}|${a.name}|${a.attempt}`.localeCompare(`${b.uri}|${b.name}|${b.attempt}`));
}

/** The kinds of the messages that must be the same in a serial stream and one written with workers, with how many of each. */
export function kindCounts(envelopes: readonly Envelope[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const envelope of envelopes) {
    const kind = Object.keys(envelope)[0] ?? "empty";
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return counts;
}
