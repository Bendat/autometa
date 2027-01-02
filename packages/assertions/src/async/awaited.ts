/**
 * A chain an asynchronous custom matcher came before can be awaited. This is what that needs: waiting for its verdicts,
 * and telling the host nothing of a failure the caller took by awaiting it.
 */

const pendingChains = new WeakSet<object>();

/** Notes that `chain`, or a collecting view of one, is thenable because of an asynchronous matcher. */
export function markPending(chain: object): void {
  pendingChains.add(chain);
}

export function isPendingChain(chain: unknown): boolean {
  return typeof chain === "object" && chain !== null && pendingChains.has(chain);
}

/** The verdict of one asynchronous matcher of a chain. */
export interface PendingVerdict {
  /** Rejects with what the verdict failed with, once it is recorded where it has to be. */
  readonly outcome: Promise<unknown>;
  /** Whether its failure is recorded where the chain's failures are collected, so awaiting it need not throw. */
  readonly recorded: boolean;
  /** Called when the caller awaits it: the failure is theirs, and the host is not told of it. */
  take(): void;
}

/** How the verdicts of a chain ended. */
export interface Settled {
  /** The first that failed, in the chain's order. */
  readonly failure?: { readonly error: unknown; readonly recorded: boolean };
}

/**
 * Takes every verdict and waits for all of them, in the order of the chain. A verdict that ended in something that is
 * not an assertion failure, but was to be collected, is rejected with, as its block would.
 */
export async function settle(pending: readonly PendingVerdict[]): Promise<Settled> {
  // Taken before anything is waited for: the host asks about a verdict as soon as the step ends.
  pending.forEach((verdict) => verdict.take());
  let failure: Settled["failure"];
  for (const verdict of pending) {
    try {
      await verdict.outcome;
    } catch (error) {
      failure ??= { error, recorded: verdict.recorded };
    }
  }
  return failure ? { failure } : {};
}

/**
 * The verdict as the host is told it: it rejects with the verdict's failure unless the caller took it. Nothing is decided
 * until the host asks, which a step does when it ends, so an `await` anywhere in the step counts. A host that asks at once
 * is answered after the microtask in which an `await` on the call takes the chain.
 */
export function unlessTaken(verdict: Promise<unknown>, taken: () => boolean): Promise<unknown> {
  const ask = (): Promise<unknown> =>
    verdict.then(
      () => undefined,
      async (error: unknown) => {
        await undefined;
        if (!taken()) {
          throw error;
        }
      }
    );
  return {
    then: <R1, R2>(done?: ((value: unknown) => R1 | PromiseLike<R1>) | null, failed?: ((error: unknown) => R2 | PromiseLike<R2>) | null) =>
      ask().then(done, failed),
    catch: <R>(failed?: ((error: unknown) => R | PromiseLike<R>) | null) => ask().catch(failed),
    finally: (last?: (() => void) | null) => ask().finally(last),
    [Symbol.toStringTag]: "Promise",
  };
}
