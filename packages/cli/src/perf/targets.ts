/**
 * A load's allow-list (design performance-mode PF34 lock 3, PF35): the origins its environment lists in `perf.targets`,
 * and nothing else. A request to an origin the list does not have, a redirect's hop included, is refused before it is
 * sent (AM3601), and the load is told so it stops. It is asked for in two places:
 *
 * - **Autometa's clients.** Every client `@autometa/http` builds asks the request guard before it sends, and its fetch
 *   and undici transports, which follow redirects themselves, ask again before each hop.
 * - **`fetch` called directly.** `fetch` is wrapped for the first URL, and Node's global dispatcher for every dispatch it
 *   makes, which covers the redirects `fetch` follows itself and a `fetch` kept from before the load.
 *
 * The allow-list guards HTTP made through `fetch` and Autometa's clients. Not covered: an undici call given a
 * dispatcher of its own, a `Client` or `Pool` set as the global dispatcher (it sends to its own origin whatever the
 * dispatch names), what a hook or step sends through a global dispatcher it has just set (see below), and `node:http`,
 * `node:https` and other clients that open sockets themselves.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import { DiagnosticError } from "@autometa/errors";
import { registerTestListener } from "@autometa/events";
import { installRequestGuard } from "@autometa/http/internal";
// undici ships CommonJS only: a default import, destructured, is what every ES module loader can read.
import undici, { type Dispatcher } from "undici";

/** A request went to an origin `perf.targets` does not list. Exit code 2: the config, not the target, is what to change. */
export const AM3601 = "AM3601";

/** The origins of `perf.targets`, parsed: a scheme, a host or a `*.` suffix, and a port. */
interface TargetPattern {
  readonly protocol: string;
  /** The host, or for `*.example.test` the suffix `.example.test`. */
  readonly host: string;
  readonly wildcard: boolean;
  /** As `URL.port` has it: empty for the scheme's default port. */
  readonly port: string;
}

const WILDCARD = "*.";

/** `https://*.staging.example.test` parsed with the wildcard taken out, so `URL` normalises the rest. */
const patternOf = (target: string): TargetPattern => {
  const wildcard = target.includes(`://${WILDCARD}`);
  const url = new URL(wildcard ? target.replace(`://${WILDCARD}`, "://") : target);
  return { protocol: url.protocol, host: wildcard ? `.${url.hostname}` : url.hostname, wildcard, port: url.port };
};

const matches = (pattern: TargetPattern, url: URL): boolean =>
  pattern.protocol === url.protocol &&
  pattern.port === url.port &&
  (pattern.wildcard ? url.hostname.endsWith(pattern.host) : url.hostname === pattern.host);

/** Whether `url` goes to an origin of `targets`. Loopback is not implied: it is allowed only when listed. */
export function matchesTargets(targets: readonly string[], url: URL): boolean {
  return targets.some((target) => matches(patternOf(target), url));
}

/** The first request the guard refused. */
export interface TargetRefusal {
  readonly origin: string;
  readonly method: string;
  readonly error: DiagnosticError;
}

export interface TargetGuardOptions {
  readonly targets: readonly string[];
  /** The environment the load runs in, for the message. */
  readonly environment: string;
  /** Called once, for the first refusal: the load stops. */
  readonly onRefused: (refusal: TargetRefusal) => void;
}

export interface TargetGuard {
  /**
   * Cancels every `fetch` made through the guard that is still in flight, and any made after: once the grace is over,
   * what is still running was abandoned, and a response that never ends would hold the process open. It goes through
   * the global dispatcher, not the load's client, so ending the client does not end it.
   */
  abandon(): void;
  /** Puts the request guard, `fetch` and the global dispatcher back as they were. */
  uninstall(): void;
}

/**
 * A dispatcher that asks `check` before every dispatch, which `fetch` makes once for each hop of a redirect, and hands
 * on the handler it is given as it is, so it works whichever version of undici the dispatcher and the caller are.
 *
 * It hands on `maxRedirections: 0`, as `fetch` does: a redirect followed inside the dispatcher, by undici's redirect
 * interceptor composed onto it, would be sent without being checked, so the redirect comes back to the caller.
 *
 * It holds the dispatcher it guards and calls it as itself. A `Proxy`, `dispatcher.compose(...)`'s included, would call
 * its methods with the proxy as `this`, which a dispatcher with `#private` fields (`RetryAgent`) refuses. What the
 * dispatcher it extends does through `this.dispatch`, `request` and `stream` among it, is checked as `fetch` is.
 */
class GuardedDispatcher extends undici.Dispatcher {
  constructor(
    readonly guarded: Dispatcher,
    private readonly check: (options: Dispatcher.DispatchOptions) => void
  ) {
    super();
  }

  override dispatch(options: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandler): boolean {
    this.check(options);
    const unfollowed: Dispatcher.DispatchOptions & { maxRedirections: number } = { ...options, maxRedirections: 0 };
    return this.guarded.dispatch(unfollowed, handler);
  }

  override close(callback: () => void): void;
  override close(): Promise<void>;
  override close(callback?: () => void): Promise<void> | void {
    return callback ? this.guarded.close(callback) : this.guarded.close();
  }

  override destroy(error: Error | null, callback: () => void): void;
  override destroy(callback: () => void): void;
  override destroy(error: Error | null): Promise<void>;
  override destroy(): Promise<void>;
  override destroy(...args: unknown[]): Promise<void> | void {
    return (this.guarded.destroy as (...passed: unknown[]) => Promise<void> | void).apply(this.guarded, args);
  }
}

function dispatcherGuard(check: (options: Dispatcher.DispatchOptions) => void) {
  const own = new WeakSet<Dispatcher>();
  const guard = (dispatcher: Dispatcher): Dispatcher => {
    if (own.has(dispatcher)) return dispatcher;
    const wrapper = new GuardedDispatcher(dispatcher, check);
    own.add(wrapper);
    return wrapper;
  };
  return {
    guard,
    /**
     * Guards the global dispatcher there is now, the one Node's `fetch` sends with as well as undici's; one set since
     * the last call is guarded too.
     */
    install: (): void => {
      const current = undici.getGlobalDispatcher();
      if (!own.has(current)) undici.setGlobalDispatcher(guard(current));
    },
    uninstall: (): void => {
      const current = undici.getGlobalDispatcher();
      if (own.has(current)) undici.setGlobalDispatcher((current as GuardedDispatcher).guarded);
    },
  };
}

/**
 * A `fetch` call's init with its undici `dispatcher` swapped for the guarded one. Node's `fetch` is undici's and reads
 * `dispatcher`, but the global `RequestInit` type is the DOM lib's, which has no `dispatcher` and whose body and header
 * types are not undici's, so the two types do not overlap and TypeScript refuses a direct cast (TS2352, under the DOM
 * lib the umbrella package type-checks with). The value is what `fetch` is given either way; this is the one place the
 * types are crossed.
 */
const withDispatcher = (init: RequestInit | undefined, dispatcher: Dispatcher): RequestInit =>
  ({ ...init, dispatcher }) as unknown as RequestInit;

/**
 * The signal a `fetch` call goes by, by fetch's own rule: one given to the call replaces the `Request`'s, and `null`
 * there removes it; with none given, the `Request`'s. Only that one is combined with the load's end.
 */
const callerSignal = (input: Parameters<typeof fetch>[0], init: RequestInit | undefined): AbortSignal | null => {
  if (init?.signal !== undefined) return init.signal;
  return input instanceof Request ? input.signal : null;
};

/** `init`, cancelled by `ending` too, as well as by the signal the call would otherwise go by. */
const endingWith = (input: Parameters<typeof fetch>[0], init: RequestInit | undefined, ending: AbortSignal): RequestInit => {
  const own = callerSignal(input, init);
  return { ...init, signal: own === null ? ending : AbortSignal.any([ending, own]) };
};

/** The URL an address names, or nothing when it names no absolute one: such a request cannot be checked. */
const urlOf = (address: unknown): URL | undefined => {
  try {
    return new URL(String(address));
  } catch {
    return undefined;
  }
};

const methodOf = (input: unknown, init: unknown): string => {
  const fromInit = typeof init === "object" && init !== null && "method" in init ? init.method : undefined;
  const fromRequest = typeof input === "object" && input !== null && "method" in input ? input.method : undefined;
  return String(fromInit ?? fromRequest ?? "GET").toUpperCase();
};

/** Installs the guard for the length of a load. */
export function installTargetGuard(options: TargetGuardOptions): TargetGuard {
  const patterns = options.targets.map(patternOf);
  const refusals = new WeakSet<Error>();
  let told = false;
  const listedIn = `the "${options.environment}" environment's perf.targets`;
  const refuse = (url: URL | undefined, method: string, from: URL | undefined): DiagnosticError => {
    const went =
      from !== undefined && url !== undefined && from.origin !== url.origin
        ? `A request was redirected from ${from.origin} to ${url.origin}`
        : `A request went to ${url?.origin}`;
    const error = new DiagnosticError(
      AM3601,
      url === undefined
        ? `A request named no absolute URL, so it cannot be checked against ${listedIn} ` +
            `(${options.targets.join(", ")}). The load stopped before sending it. Give the request an absolute URL.`
        : `${went}, which ${listedIn} does not list ` +
            `(${options.targets.join(", ")}). The load stopped before sending it. Add the origin to ` +
            `environments.${options.environment}.perf.targets if the load should reach it.`,
      { exitCode: 2 }
    );
    refusals.add(error);
    if (!told) {
      told = true;
      options.onRefused({ origin: url?.origin ?? "(no absolute URL)", method, error });
    }
    return error;
  };
  const check = (url: URL | undefined, method: string, from?: URL): void => {
    if (url === undefined || !patterns.some((pattern) => matches(pattern, url))) {
      throw refuse(url, method, from);
    }
  };

  const uninstallGuard = installRequestGuard(({ url, method, redirectedFrom }) => check(url, method, redirectedFrom));
  // Where the `fetch` call under way began, so that a refused hop can say what redirected it.
  const started = new AsyncLocalStorage<URL>();
  const dispatchers = dispatcherGuard(({ origin, method }) => {
    check(urlOf(origin), method, started.getStore());
  });
  dispatchers.install();
  // A global dispatcher the suite sets is guarded from the next scenario, hook or step that starts or ends, so
  // `request` and whatever else sends with it are checked too. Code that sets one and sends with it at once is not seen
  // in between. Each look is one global read and a set lookup.
  const look = (): void => dispatchers.install();
  const stopWatching = registerTestListener(
    { onScenarioStarted: look, onHookStarted: look, onHookCompleted: look, onStepStarted: look, onStepCompleted: look },
    { name: "autometa performance mode targets" }
  );
  const original = globalThis.fetch;
  // Aborted once the load has abandoned what it still has in flight (see `abandon`).
  const ending = new AbortController();
  const guardedFetch: typeof fetch = (input, init) => {
    // A dispatcher set since the load began, by a `BeforeAll`, say, is guarded as the first was.
    dispatchers.install();
    let address: string;
    let url: URL | undefined;
    try {
      // What `fetch` would send to: a `Request`'s URL, or anything else read as a string, once, and sent as read.
      address = input instanceof Request ? input.url : String(input);
      url = urlOf(address);
      check(url, methodOf(input, init));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    // A dispatcher given to the call is used instead of the global one, so it is guarded too. A `Request` may carry one
    // that cannot be read back (a private field), so a `Request` is always given one: the call's, or the global one.
    const own = (init as { dispatcher?: Dispatcher } | undefined)?.dispatcher;
    const target = input instanceof Request ? input : address;
    const chosen = own ?? (input instanceof Request ? undici.getGlobalDispatcher() : undefined);
    const cancellable = endingWith(input, init, ending.signal);
    const sent = chosen === undefined ? cancellable : withDispatcher(cancellable, dispatchers.guard(chosen));
    return started.run(url as URL, () => original(target, sent)).catch((error: unknown) => {
      // `fetch` wraps what a dispatcher throws in "fetch failed": the refusal is what the caller should see.
      const cause = error instanceof Error ? (error as Error & { cause?: unknown }).cause : undefined;
      throw cause instanceof Error && refusals.has(cause) ? cause : error;
    });
  };
  globalThis.fetch = guardedFetch;
  return {
    abandon: () => ending.abort(new Error("The load is over: a request it abandoned when the grace ran out was cancelled.")),
    uninstall: () => {
      uninstallGuard();
      stopWatching();
      dispatchers.uninstall();
      if (globalThis.fetch === guardedFetch) {
        globalThis.fetch = original;
      }
    },
  };
}
