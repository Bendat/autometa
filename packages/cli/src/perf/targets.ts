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
 * `node:http`, `node:https` and other clients that open sockets themselves are not covered: the allow-list guards HTTP
 * made through `fetch` and Autometa's clients.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import { DiagnosticError } from "@autometa/errors";
import { installRequestGuard } from "@autometa/http/internal";
import { getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from "undici";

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
  /** Puts the request guard, `fetch` and the global dispatcher back as they were. */
  uninstall(): void;
}

/**
 * Asks `check` before every dispatch of a dispatcher, which `fetch` makes once for each hop of a redirect. What it is
 * asked to send is handed on untouched, so it works whichever version of undici the dispatcher and the caller are.
 */
function dispatcherGuard(check: (options: Dispatcher.DispatchOptions) => void) {
  const guarded = new WeakMap<Dispatcher, Dispatcher>();
  const guard = (dispatcher: Dispatcher): Dispatcher => {
    if (guarded.has(dispatcher)) return dispatcher;
    const dispatch: Dispatcher["dispatch"] = (options, handler) => {
      check(options);
      return dispatcher.dispatch(options, handler);
    };
    const proxy = new Proxy(dispatcher, {
      get: (target, key) => (key === "dispatch" ? dispatch : (target as unknown as Record<string | symbol, unknown>)[key]),
    });
    guarded.set(proxy, dispatcher);
    return proxy;
  };
  return {
    guard,
    /**
     * Guards the global dispatcher there is now, the one Node's `fetch` sends with as well as undici's; one set since
     * the last call is guarded too.
     */
    install: (): void => {
      const current = getGlobalDispatcher();
      if (!guarded.has(current)) setGlobalDispatcher(guard(current));
    },
    uninstall: (): void => {
      const own = guarded.get(getGlobalDispatcher());
      if (own !== undefined) setGlobalDispatcher(own);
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

const urlOf = (input: unknown): URL | undefined => {
  try {
    if (input instanceof URL) return input;
    if (typeof input === "string") return new URL(input);
    if (typeof input === "object" && input !== null && "url" in input && typeof input.url === "string") return new URL(input.url);
  } catch {
    return undefined;
  }
  return undefined;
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
  const refuse = (url: URL, method: string, from: URL | undefined): DiagnosticError => {
    const went =
      from !== undefined && from.origin !== url.origin
        ? `A request was redirected from ${from.origin} to ${url.origin}`
        : `A request went to ${url.origin}`;
    const error = new DiagnosticError(
      AM3601,
      `${went}, which the "${options.environment}" environment's perf.targets does not list ` +
        `(${options.targets.join(", ")}). The load stopped before sending it. Add the origin to ` +
        `environments.${options.environment}.perf.targets if the load should reach it.`,
      { exitCode: 2 }
    );
    refusals.add(error);
    if (!told) {
      told = true;
      options.onRefused({ origin: url.origin, method, error });
    }
    return error;
  };
  const check = (url: URL, method: string, from?: URL): void => {
    if (!patterns.some((pattern) => matches(pattern, url))) {
      throw refuse(url, method, from);
    }
  };

  const uninstallGuard = installRequestGuard(({ url, method, redirectedFrom }) => check(url, method, redirectedFrom));
  // Where the `fetch` call under way began, so that a refused hop can say what redirected it.
  const started = new AsyncLocalStorage<URL>();
  const dispatchers = dispatcherGuard(({ origin, method }) => {
    const url = urlOf(origin);
    if (url !== undefined) check(url, method, started.getStore());
  });
  dispatchers.install();
  const original = globalThis.fetch;
  const guardedFetch: typeof fetch = (input, init) => {
    // A dispatcher set since the load began, by a `BeforeAll`, say, is guarded as the first was.
    dispatchers.install();
    const url = urlOf(input);
    if (url === undefined) return original(input, init);
    try {
      check(url, methodOf(input, init));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    // A dispatcher given to the call is used instead of the global one, so it is guarded too.
    const own = (init as { dispatcher?: Dispatcher } | undefined)?.dispatcher;
    const sent = own === undefined ? init : withDispatcher(init, dispatchers.guard(own));
    return started.run(url, () => original(input, sent)).catch((error: unknown) => {
      // `fetch` wraps what a dispatcher throws in "fetch failed": the refusal is what the caller should see.
      const cause = error instanceof Error ? (error as Error & { cause?: unknown }).cause : undefined;
      throw cause instanceof Error && refusals.has(cause) ? cause : error;
    });
  };
  globalThis.fetch = guardedFetch;
  return {
    uninstall: () => {
      uninstallGuard();
      dispatchers.uninstall();
      if (globalThis.fetch === guardedFetch) {
        globalThis.fetch = original;
      }
    },
  };
}
