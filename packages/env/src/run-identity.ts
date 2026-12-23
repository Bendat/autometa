import { randomBytes } from "node:crypto";

import { DiagnosticError, sharedState } from "@autometa/errors";

/**
 * The identity of a run (U1): an id that every process of the run shares and that no other run has, and the number of the
 * process within the run. The suite tree reads both for the world's `run` member and for `unique`; the command line and the
 * host adapters share the id with the processes they start, through the environment, so a Vitest, Jest or Playwright worker
 * reads the id the command made.
 */

/** The environment variable that carries the run's id from the process that made it to every process it starts. */
export const RUN_ID_ENV = "AUTOMETA_RUN_ID";

/** The environment variable that carries a process's own number, when the process that started it knows it. */
export const WORKER_ENV = "AUTOMETA_WORKER";

/** The code of a run id or a worker number that cannot be used. */
export const RUN_IDENTITY_ERROR_CODE = "AM2537";

/** What a process knows of its run. */
export interface RunIdentity {
  /** The run's id: the same in every process of the run, and in the Messages stream's `testRunStarted`. */
  readonly id: string;
  /** The process's number within the run: `0` when the run has no workers. */
  readonly worker: number;
}

const RUN_ID = /^[0-9a-z]{8,32}$/u;

/** How many characters a made id has: enough base 36 digits to hold 64 bits (36^13 is about 1.7e20, 2^64 about 1.8e19). */
const ID_LENGTH = 13;

/** Whether a value can be a run id: 8 to 32 lower-case letters and digits, so it is safe in a URL, a file name and a database key. */
export const isRunId = (value: unknown): value is string => typeof value === "string" && RUN_ID.test(value);

/** A new run id: 64 random bits written in base 36, 13 characters. Unique across runs that are going at the same time. */
export function newRunId(): string {
  let bits = 0n;
  for (const byte of randomBytes(8)) {
    bits = (bits << 8n) | BigInt(byte);
  }
  return bits.toString(36).padStart(ID_LENGTH, "0");
}

const refuse = (message: string): DiagnosticError => new DiagnosticError(RUN_IDENTITY_ERROR_CODE, message, { exitCode: 2 });

const badId = (value: string, where: string): DiagnosticError =>
  refuse(`${where} is ${JSON.stringify(value)}, which is not a run id. A run id is 8 to 32 lower-case letters and digits, such as ${newRunId()}.`);

const badWorker = (value: string, where: string): DiagnosticError =>
  refuse(`${where} is ${JSON.stringify(value)}, which is not a worker number. It is a whole number, 0 or more.`);

const isWorkerNumber = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;

/** The environment variables a host sets in each of its worker processes, in the order they are read. */
const HOST_WORKER_VARIABLES: readonly string[] = [WORKER_ENV, "TEST_WORKER_INDEX", "VITEST_WORKER_ID", "JEST_WORKER_ID"];

interface Kept {
  /** What was set on purpose: it wins over the environment. */
  explicit: RunIdentity | undefined;
  /** The id this process made for itself, when nothing shared one: kept, so every read says the same. */
  own: string | undefined;
}

/** Shared state (D-114), so two copies of this package in one process agree on the identity. A shape change raises its version. */
const keptState = sharedState<Kept>("@autometa/env/run-identity", 1, "@autometa/env");

const kept = (): Kept => keptState.getOrCreate(() => ({ explicit: undefined, own: undefined }));

/** The worker number a process has: its own variable, else the host's. */
function workerFrom(env: Readonly<Record<string, string | undefined>>): number {
  for (const name of HOST_WORKER_VARIABLES) {
    const value = env[name];
    if (value === undefined || value.trim().length === 0) {
      continue;
    }
    const worker = /^\d+$/u.test(value.trim()) ? Number(value.trim()) : -1;
    if (!isWorkerNumber(worker)) {
      throw badWorker(value, name);
    }
    return worker;
  }
  return 0;
}

/**
 * What this process knows of its run: what {@link setRunIdentity} set, else the id in `AUTOMETA_RUN_ID` (the command, or a
 * host's setup, shared it) and the worker number the process's own variable or its host gives, else an id the process
 * makes for itself and worker `0`. An id the process made is its own: a process that nothing shared an id with (a Vitest
 * or Jest file run on its own) is a run of one.
 *
 * @throws DiagnosticError AM2537 for an id or a worker number in the environment that cannot be used.
 */
export function runIdentity(env: Readonly<Record<string, string | undefined>> = process.env): RunIdentity {
  const state = kept();
  if (state.explicit !== undefined) {
    return state.explicit;
  }
  const shared = env[RUN_ID_ENV];
  let id: string;
  if (shared !== undefined && shared.length > 0) {
    if (!isRunId(shared)) {
      throw badId(shared, RUN_ID_ENV);
    }
    id = shared;
  } else {
    state.own ??= newRunId();
    id = state.own;
  }
  return Object.freeze({ id, worker: workerFrom(env) });
}

/**
 * Whether this process is sure nobody used its worker number before it in the run: the command set the number itself
 * ({@link setRunIdentity}), or the standalone runtime forked this process under a number of its own in `AUTOMETA_WORKER`,
 * and it gives each process a number no earlier process had. A number a host gave (`VITEST_WORKER_ID`, `JEST_WORKER_ID`,
 * `TEST_WORKER_INDEX`) may be one a worker had before: Jest starts a recycled worker under its old number. Such a process
 * cannot know its count of values starts at nothing.
 */
export function ownsWorkerNumber(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (kept().explicit !== undefined) {
    return true;
  }
  const value = env[WORKER_ENV];
  return value !== undefined && value.trim().length > 0;
}

/**
 * Says what this process's identity is, whatever the environment holds. The command line sets it for its own process, and a
 * worker pool's workers are given theirs through the environment instead.
 *
 * @throws DiagnosticError AM2537 for an id or a worker number that cannot be used.
 */
export function setRunIdentity(identity: RunIdentity): void {
  if (!isRunId(identity.id)) {
    throw badId(String(identity.id), "The run id");
  }
  if (!isWorkerNumber(identity.worker)) {
    throw badWorker(String(identity.worker), "The worker number");
  }
  kept().explicit = Object.freeze({ id: identity.id, worker: identity.worker });
}

/** Forgets what {@link setRunIdentity} set and the id this process made for itself: the next read starts over. Not supported: it may change or go in any release. */
export function clearRunIdentity(): void {
  const state = kept();
  state.explicit = undefined;
  state.own = undefined;
}

/**
 * Makes sure `env` carries a run id for the processes that inherit it, and returns it: the one already there, or a new one.
 * A host's setup (a Vitest plugin, a Playwright loader) calls it in the process that starts the workers, before it starts
 * them.
 *
 * @throws DiagnosticError AM2537 when the id that is there cannot be used.
 */
export function shareRunId(env: Record<string, string | undefined> = process.env): string {
  const there = env[RUN_ID_ENV];
  if (there !== undefined && there.length > 0) {
    if (!isRunId(there)) {
      throw badId(there, RUN_ID_ENV);
    }
    return there;
  }
  const id = newRunId();
  env[RUN_ID_ENV] = id;
  return id;
}

/** The variables that give a process the identity `identity`: for the environment of a worker the run starts. */
export function runIdentityEnv(identity: RunIdentity): Record<string, string> {
  return { [RUN_ID_ENV]: identity.id, [WORKER_ENV]: String(identity.worker) };
}
