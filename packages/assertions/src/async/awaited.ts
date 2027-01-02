/**
 * The chain an asynchronous custom matcher returns can be awaited. This is what that needs: marking such a chain, and
 * telling the host nothing of a failure the caller took by awaiting it.
 */

/** What is known of a chain that can be awaited. */
export interface AwaitedChain {
  /** Whether the failure is recorded where the chain's failures are collected, so awaiting it need not throw. */
  readonly collected: boolean;
}

const chains = new WeakMap<object, AwaitedChain>();

/** Makes `chain` awaitable: `await` takes `outcome`. The three members are not enumerable, like the custom matchers. */
export function makeAwaitable(chain: object, outcome: () => Promise<unknown>, details: AwaitedChain): void {
  const then = (done?: ((value: unknown) => unknown) | null, failed?: ((error: unknown) => unknown) | null) =>
    outcome().then(done, failed);
  Object.defineProperties(chain, {
    then: { value: then, configurable: true },
    catch: { value: (failed?: ((error: unknown) => unknown) | null) => then(undefined, failed), configurable: true },
    finally: { value: (last?: (() => void) | null) => then().finally(last), configurable: true },
  });
  chains.set(chain, details);
}

/** What `chain` is, when it is one that can be awaited. */
export function awaitedChain(chain: unknown): AwaitedChain | undefined {
  return typeof chain === "object" && chain !== null ? chains.get(chain) : undefined;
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
