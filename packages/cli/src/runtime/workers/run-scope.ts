// The run's own part, in the command's process (D-147 items 3 and 4, D-155): `BeforeRun` before any feature runs or any
// worker is started, the run's fixtures built here and read by workers over the channel, `AfterRun` and the fixtures'
// cleanups after the last feature, or the last worker. A run in one process goes the same way, so what it reports and
// streams is what a run with workers does.
import { redact } from "@autometa/env";
import { featureScopeHooks, type FeatureScopeHooks } from "@autometa/executor/internal";
import { toViewError, type ViewError } from "@autometa/messages/view";
import { beforeRunOutcomes, isRunStandIn, readRunFixture, type RunFixtureAddress } from "@autometa/suite-tree";

import { errorContextFor, type RuntimeSession } from "../cli-runtime";
import type { StandalonePlan } from "../standalone-run";
import { AM2540, LARGE_RUN_VALUE_BYTES, encodeRunValue } from "./run-data";
import { serializeError, type FixtureReply, type SerializedBeforeRun } from "./protocol";

/** Writes what a `BeforeRun` hook threw, once, under the hook's name. */
export const runHookReporter =
  (report: { failure(name: string, error: ViewError): void }, projectRoot: string) =>
  (hook: string, error: unknown): void =>
    report.failure(redact(hook), toViewError(error, errorContextFor(projectRoot)));

export interface RunScope {
  /**
   * Runs every `BeforeRun` hook that a feature with something to run reaches, feature by feature in file order, as a
   * serial run meets them, and returns what became of each. A hook that fails is reported here, once, and fails the
   * features it reaches, in their worker. With `stop` true, no further feature's hooks start.
   */
  setUp(stop: () => boolean): Promise<readonly SerializedBeforeRun[]>;
  /** A run fixture's value for a worker: built on the first request, the same answer to every request after it. */
  read(fixture: RunFixtureAddress): Promise<FixtureReply>;
  /** `AfterRun` and the run fixtures' cleanups. What fails is reported by the session, as a hook failure. */
  tearDown(): Promise<void>;
}

/** Answers the workers' reads of run fixtures: each is built here on the first read, and the answer is every later one's. */
export function createRunReader(warn: (line: string) => void): (fixture: RunFixtureAddress) => Promise<FixtureReply> {
  const replies = new Map<string, Promise<FixtureReply>>();

  const build = async (fixture: RunFixtureAddress): Promise<FixtureReply> => {
    try {
      const encoded = encodeRunValue(await readRunFixture(fixture));
      if (encoded.bytes > LARGE_RUN_VALUE_BYTES) {
        warn(
          `${AM2540} warning: The run fixture "${fixture.name}" of "${fixture.node}" is ${(encoded.bytes / 1024 / 1024).toFixed(1)} MB once encoded, ` +
            "and is copied into every worker. Return what a worker needs to build or fetch the rest (an address, a path, ids)."
        );
      }
      return { value: encoded.data };
    } catch (error) {
      return { error: serializeError(error) };
    }
  };

  return (fixture) => {
    const key = JSON.stringify([fixture.node, fixture.space, fixture.name, fixture.layer]);
    let reply = replies.get(key);
    if (reply === undefined) {
      reply = build(fixture);
      replies.set(key, reply);
    }
    return reply;
  };
}

/** What a worker is told of the `BeforeRun` hooks started here, once each has settled; `report` is told of one that failed. */
export async function serializedBeforeRuns(report?: (hook: string, error: unknown) => void): Promise<readonly SerializedBeforeRun[]> {
  return (await beforeRunOutcomes()).map((outcome) => {
    if (!("error" in outcome)) {
      return { hook: outcome.hook };
    }
    const failed = outcome.label ?? "A BeforeRun hook";
    report?.(failed, outcome.error);
    return { hook: outcome.hook, failed };
  });
}

export function createRunScope(
  plan: StandalonePlan,
  session: RuntimeSession,
  warn: (line: string) => void,
  /** Writes what a `BeforeRun` hook threw, under the hook's name. */
  report: (hook: string, error: unknown) => void
): RunScope {
  const reached: FeatureScopeHooks[] = [];

  return {
    async setUp(stop) {
      for (const feature of plan.features) {
        if (stop()) {
          break;
        }
        if (feature.failure || !feature.runHooks || !session.hasRunnable(feature.range)) {
          continue;
        }
        const hooks = featureScopeHooks(feature.runHooks, isRunStandIn);
        reached.push(hooks);
        try {
          await hooks.before();
        } catch {
          // The hook's failure is kept with the hook, and every feature that reaches it fails with it.
        }
      }
      // A hook the run stopped waiting for has no outcome, and no worker is started to ask for it.
      if (stop()) {
        return [];
      }
      return serializedBeforeRuns(report);
    },

    read: createRunReader(warn),

    async tearDown() {
      // Each feature's After half says its `AfterRun` hooks are owed; they run, with the run's cleanups, at the end.
      for (const hooks of reached) {
        await hooks.after();
      }
      await session.runProcessEnd();
    },
  };
}
