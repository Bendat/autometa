// A worker's end of the run's own part (D-147 items 3 and 4), for every process that is not the whole run: a standalone
// run's worker, and a load's (D-221). What became of the `BeforeRun` hooks is handed to the worker when it starts, and a
// run fixture is asked of the command's process, which answers on the same channel (`createRunReader`).
import type { FeatureHost } from "@autometa/project/runtime";
import type { RunFixtureAddress } from "@autometa/suite-tree";

import { failedBeforeRun } from "../failed-before-run";
import { decodeRunValue } from "./run-data";
import { reviveError, type FixtureReply, type SerializedBeforeRun, type SerializedError } from "./protocol";

/** A worker's request for a run fixture's value. */
export interface FixtureReadRequest {
  readonly type: "fixture-read";
  readonly id: number;
  readonly fixture: RunFixtureAddress;
}

/**
 * An error the main process made, as the worker reports it. It keeps its code, so one that is a diagnostic there is one
 * here: a run does not retry a scenario for a mistake that running it again cannot change.
 */
const reviveFailure = (error: SerializedError): Error => {
  const revived = reviveError(error);
  const { cause } = revived as { cause?: unknown };
  // One cause is read back as a list of one.
  if (Array.isArray(cause) && cause.length === 1) {
    Object.defineProperty(revived, "cause", { value: cause[0], enumerable: false, configurable: true, writable: true });
  }
  return revived;
};

export interface RunLink {
  /** How the features a worker registers reach the run: `FeatureHost.run`. */
  host(beforeRun: readonly SerializedBeforeRun[]): NonNullable<FeatureHost["run"]>;
  /** The command's process answered a read. */
  answer(reply: { readonly id: number } & FixtureReply): void;
  /** How many reads are asked and not yet answered. */
  waiting(): number;
}

/** `changed` is called whenever the number of reads waiting does. */
export const createRunLink = (send: (request: FixtureReadRequest) => void, changed: () => void = () => undefined): RunLink => {
  /** The run fixtures asked for and not yet answered, by the request's id. */
  const reads = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let lastRead = 0;
  return {
    host(beforeRun) {
      const outcomes = new Map(
        beforeRun.map(({ hook, failed }) => [hook, failed === undefined ? { hook } : { hook, error: failedBeforeRun(failed) }])
      );
      return {
        beforeRun: (hook) => outcomes.get(hook),
        read: (fixture) =>
          new Promise((resolve, reject) => {
            lastRead += 1;
            reads.set(lastRead, { resolve, reject });
            changed();
            send({ type: "fixture-read", id: lastRead, fixture });
          }),
      };
    },
    answer(reply) {
      const read = reads.get(reply.id);
      reads.delete(reply.id);
      changed();
      if ("value" in reply) {
        read?.resolve(decodeRunValue(reply.value));
      } else {
        read?.reject(reviveFailure(reply.error));
      }
    },
    waiting: () => reads.size,
  };
};
