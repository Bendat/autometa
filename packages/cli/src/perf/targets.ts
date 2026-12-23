/**
 * A load's allow-list (design performance-mode PF34 lock 3, PF35): the origins its environment lists in `perf.targets`,
 * and nothing else. While a load runs, every client `@autometa/http` builds asks the request guard before it sends, and
 * `fetch` is wrapped for code that calls it directly; a request to an origin the list does not have is refused before it
 * is sent (AM3601), and the load is told so it stops. Other transports (a database driver, a raw socket) are not covered:
 * the allow-list guards HTTP.
 */
import { DiagnosticError } from "@autometa/errors";
import { installRequestGuard } from "@autometa/http/request-guard";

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
  /** Puts the request guard and `fetch` back as they were. */
  uninstall(): void;
}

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
  let told = false;
  const refuse = (url: URL, method: string): DiagnosticError => {
    const error = new DiagnosticError(
      AM3601,
      `A request went to ${url.origin}, which the "${options.environment}" environment's perf.targets does not list ` +
        `(${options.targets.join(", ")}). The load stopped before sending it. Add the origin to ` +
        `environments.${options.environment}.perf.targets if the load should reach it.`,
      { exitCode: 2 }
    );
    if (!told) {
      told = true;
      options.onRefused({ origin: url.origin, method, error });
    }
    return error;
  };
  const check = (url: URL, method: string): void => {
    if (!patterns.some((pattern) => matches(pattern, url))) {
      throw refuse(url, method);
    }
  };

  const uninstallGuard = installRequestGuard(({ url, method }) => check(url, method));
  const original = globalThis.fetch;
  const guarded: typeof fetch = (input, init) => {
    const url = urlOf(input);
    if (url !== undefined) {
      try {
        check(url, methodOf(input, init));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    }
    return original(input, init);
  };
  globalThis.fetch = guarded;
  return {
    uninstall: () => {
      uninstallGuard();
      if (globalThis.fetch === guarded) {
        globalThis.fetch = original;
      }
    },
  };
}
