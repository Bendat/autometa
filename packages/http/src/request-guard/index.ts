/**
 * The request guard (design performance-mode PF35): one function every client built by `@autometa/http` asks before it
 * hands a request to its transport, whatever the transport. A load installs one that refuses any origin its environment
 * does not list (`perf.targets`), so a load cannot send anywhere it was not told to. The fetch and undici transports ask
 * it again before every redirect they follow. Nothing installs one otherwise, and a client with no guard sends as before.
 *
 * Kept in the process's shared state (`@autometa/http/request-guard`, version 1), so every copy of `@autometa/http` in
 * the process asks the same guard.
 *
 * @internal For Autometa's own runtimes: `autometa perf` installs it. A suite does not use it.
 */
import { sharedState } from "@autometa/errors";

/** What the guard is asked about a request: where it goes, and how. */
export interface GuardedRequest {
  /** The request's whole URL, as it is about to be sent. */
  readonly url: URL;
  /** The HTTP method, upper case. */
  readonly method: string;
  /** For a redirect's hop, the URL the call asked first. */
  readonly redirectedFrom?: URL;
}

/** Refuses a request by throwing: the call fails with what it throws, and nothing is sent. */
export type RequestGuard = (request: GuardedRequest) => void;

/** Marks what a guard threw, so the client hands it on as it is. A symbol, as the transport may be another copy's. */
const REFUSED = Symbol.for("@autometa/http/request-guard/refused");

/** Whether `error` is a guard's refusal, thrown from a transport before a hop was sent. */
export function isRefusedRequest(error: unknown): boolean {
  return typeof error === "object" && error !== null && REFUSED in error;
}

const guardState = sharedState<RequestGuard>("@autometa/http/request-guard", 1, "@autometa/http");

/**
 * Installs `guard` for every client in the process, in place of any guard there was. Returns the function that puts the
 * one before it back.
 */
export function installRequestGuard(guard: RequestGuard): () => void {
  const previous = guardState.read();
  guardState.set(guard);
  return () => {
    if (previous === undefined) {
      guardState.clear();
    } else {
      guardState.set(previous);
    }
  };
}

/**
 * Asks the installed guard about a request, which throws to refuse it. `fullUrl` is read only when a guard is installed,
 * and a URL that cannot be read or parsed is not judged here: the transport refuses it as it always has.
 * `redirectedFrom` is given for a redirect's hop: the URL the call asked first.
 */
export function guardRequest(fullUrl: () => string, method: string, redirectedFrom?: string): void {
  const guard = guardState.read();
  if (guard === undefined) {
    return;
  }
  const url = parsed(fullUrl);
  if (url === undefined) {
    return;
  }
  const from = redirectedFrom === undefined ? undefined : parsed(() => redirectedFrom);
  try {
    guard({ url, method: method.toUpperCase(), ...(from !== undefined ? { redirectedFrom: from } : {}) });
  } catch (error) {
    if (typeof error === "object" && error !== null && Object.isExtensible(error)) {
      Object.defineProperty(error, REFUSED, { value: true, configurable: true });
    }
    throw error;
  }
}

const parsed = (url: () => string): URL | undefined => {
  try {
    return new URL(url());
  } catch {
    return undefined;
  }
};
