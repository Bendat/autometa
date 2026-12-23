import { DiagnosticError } from "@autometa/errors";

import { currentStepScope, type StepScopeLike } from "../soft/scope";
import { captureCallSite, type CallSite } from "./callsite";

/**
 * The code of the error a step or a hook fails with when an async assertion was not awaited. A
 * placeholder inside the `AM5xxx` range for assertions (design notebook: error-code registry).
 */
export const UNAWAITED_ASSERTION_CODE = "AM5001";

/** One async assertion that was started but never awaited. */
export interface UnawaitedAssertion {
  /** The matcher, as written: `resolves.toBe`, `rejects.toThrow`, `eventually.toMatchObject`. */
  readonly matcher: string;
  /** Where the user's code called it, as `file:line`. Absent when no frame could be read. */
  readonly location?: string;
  /** How the assertion stood when the step or hook ended, for the message. */
  readonly state: "pending" | "passed" | "failed";
  /** For `state: "failed"`, the first line of why. */
  readonly failure?: string;
}

/**
 * Fails a step or a hook in which an async assertion (`resolves`, `rejects`, `eventually`) was created
 * but never awaited, so it could not fail it and, left alone, would have passed silently.
 * A `DiagnosticError` with `AM5001`: the message is the code, then the detail.
 */
export class UnawaitedAssertionError extends DiagnosticError {
  /** The assertions that were not awaited. */
  public readonly unawaited: readonly UnawaitedAssertion[];

  constructor(unawaited: readonly UnawaitedAssertion[], options: UnawaitedOptions = {}) {
    super(UNAWAITED_ASSERTION_CODE, formatDetail(unawaited, options), "cause" in options ? { cause: options.cause } : {});
    this.name = "UnawaitedAssertionError";
    this.unawaited = unawaited;
  }
}

interface UnawaitedOptions {
  readonly cause?: unknown;
  /** What forgot the await, for the message. A step by default. */
  readonly scope?: "step" | "hook";
}

function describeOne(entry: UnawaitedAssertion): string {
  return `'${entry.matcher}'${entry.location ? ` at ${entry.location}` : ""}`;
}

function stateNote(entry: UnawaitedAssertion, noun: string): string | undefined {
  if (entry.state === "failed") {
    return `it had already failed: ${entry.failure ?? "see the matcher's own message"}`;
  }
  if (entry.state === "passed") {
    return "it had already passed, but nothing was waiting for the result";
  }
  return `it had not finished when the ${noun} ended`;
}

function formatDetail(
  unawaited: readonly UnawaitedAssertion[],
  options: UnawaitedOptions
): string {
  const noun = options.scope ?? "step";
  const lines: string[] = [];
  const [only] = unawaited;
  if (unawaited.length === 1 && only) {
    lines.push(`un-awaited assertion ${describeOne(only)}`);
    lines.push(`  ${stateNote(only, noun)}`);
  } else {
    lines.push(`${unawaited.length} un-awaited assertions`);
    unawaited.forEach((entry, index) => {
      lines.push(`  ${index + 1}) ${describeOne(entry)}: ${stateNote(entry, noun)}`);
    });
  }
  lines.push(
    `An async assertion can only fail the ${noun} when it is awaited: add \`await\` before it ` +
      `(or return it from the ${noun}).`
  );
  if ("cause" in options) {
    const cause = options.cause;
    const text = cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause);
    lines.push("", `The ${noun} also failed with ${text.split("\n")[0]}`);
  }
  return lines.join("\n");
}

interface Pending {
  readonly matcher: string;
  readonly site: CallSite | undefined;
  readonly controller: AbortController;
  awaited: boolean;
  state: "pending" | "passed" | "failed";
  failure?: string;
}

interface Registry {
  open: boolean;
  readonly records: Pending[];
}

const registries = new WeakMap<StepScopeLike, Registry>();

function registryFor(scope: StepScopeLike): Registry {
  const existing = registries.get(scope);
  if (existing) {
    return existing;
  }
  const registry: Registry = { open: true, records: [] };
  registries.set(scope, registry);
  scope.onStepEnd(async (outcome) => {
    registry.open = false;
    const unawaited = registry.records.filter((record) => !record.awaited);
    if (unawaited.some((record) => record.state === "pending")) {
      // Let promises that are about to settle do so, so the message can say whether the
      // forgotten assertion had passed or failed. One macrotask, and only on this path.
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    // Whatever is still running when the step ends has nobody to report to: stop it, so a
    // polling loop does not keep going (and holding the process) after its step is over.
    for (const record of registry.records) {
      record.controller.abort();
    }
    if (unawaited.length === 0) {
      return undefined;
    }
    return new UnawaitedAssertionError(
      unawaited.map((record) => ({
        matcher: record.matcher,
        ...(record.site ? { location: record.site.location } : {}),
        state: record.state,
        ...(record.failure !== undefined ? { failure: record.failure } : {}),
      })),
      { scope: scope.kind, ...(outcome.threw ? { cause: outcome.error } : {}) }
    );
  });
  return registry;
}

/**
 * A promise that notices when somebody takes its result. `await`, `.then`, `.catch`,
 * `.finally`, `Promise.all` and returning it from an async function all end in a call to
 * `then`, so that call is the signal. Settlement is not: a promise that rejects later, or that
 * has a rejection handler attached after the fact, is still "awaited" once `then` was called.
 */
class TrackedPromise<T> extends Promise<T> {
  // `then` and friends hand back plain promises; only the one returned to the user is tracked.
  static override get [Symbol.species](): PromiseConstructor {
    return Promise;
  }

  public pending: Pending | undefined;

  public override then<R1 = T, R2 = never>(
    onFulfilled?: ((value: T) => R1 | PromiseLike<R1>) | null,
    onRejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null
  ): Promise<R1 | R2> {
    if (this.pending) {
      this.pending.awaited = true;
    }
    return super.then(onFulfilled, onRejected);
  }
}

/**
 * Runs an async matcher so that a forgotten `await` is caught. Inside a running step or hook the
 * returned promise is tracked, and when it ends it fails with `AM5001` for every
 * tracked promise nobody took. Outside them there is no scope to hang the check on, so the
 * matcher's own promise is returned untouched: nothing is detected, and nothing is hidden.
 *
 * `entry` is the function the user's code called to start the matcher; the call site is the
 * frame above it. `run` receives a signal that aborts when the step or hook ends.
 */
export function trackAsync<T>(
  matcher: string,
  run: (signal: AbortSignal | undefined) => Promise<T>,
  entry: (...args: never[]) => unknown
): Promise<T> {
  const scope = currentStepScope();
  const registry = scope ? registryFor(scope) : undefined;
  if (!registry || !registry.open) {
    return run(undefined);
  }

  const site = captureCallSite(entry);
  const pending: Pending = {
    matcher,
    site,
    controller: new AbortController(),
    awaited: false,
    state: "pending",
  };
  registry.records.push(pending);

  const inner = run(pending.controller.signal);
  inner.then(
    () => {
      pending.state = "passed";
    },
    (error: unknown) => {
      pending.state = "failed";
      const text = error instanceof Error ? error.message : String(error);
      pending.failure = text.split("\n")[0] ?? text;
    }
  );

  const tracked = new TrackedPromise<T>((resolve, reject) => {
    inner.then(resolve, reject);
  });
  tracked.pending = pending;
  // An un-awaited promise that rejects must not become an unhandled rejection: the step-end
  // error reports it, with the reason. Calling the base `then` leaves `awaited` untouched.
  Promise.prototype.then.call(tracked, undefined, () => undefined);
  return tracked;
}
