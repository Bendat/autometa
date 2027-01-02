/**
 * What a load's process puts in place before the project's modules load, in the command and in each worker: the target
 * guard, then the default transport. A support or step module that sends a request as it is imported is held to
 * `perf.targets` (AM3601), and a client it creates with no transport of its own takes the load's, as later ones do.
 * The process then registers its features, and puts everything back once, however it ends.
 */
import { installDefaultTransport } from "@autometa/http/internal";
import { createUndiciTransport } from "@autometa/http/undici";
import undici from "undici";

import { registerFeatures, type RegisterFeaturesOptions, type RegisteredFeatures } from "../runtime/standalone-features";
import { installTargetGuard, type TargetRefusal } from "./targets";

export interface LoadProcessOptions {
  readonly targets: readonly string[];
  readonly environment: string;
  /** `perf.transport`: what a client created without a transport sends with. */
  readonly transport: "undici" | "fetch";
  /** A request to an origin `targets` does not list was refused: the first, once. */
  readonly onRefused: (refused: TargetRefusal) => void;
  /**
   * How this process ends the load's client, once the grace and the tear-down are over: a worker closes it within a
   * bound and then exits; the command, which does not exit itself, drops it.
   */
  readonly endAgent: (agent: InstanceType<typeof undici.Agent>) => Promise<void>;
}

export interface PreparedLoadProcess {
  /**
   * Puts the process back, once: the load's requests still in flight through `fetch` are cancelled, the client ended,
   * the default transport restored and the guard removed. What is still in flight was abandoned by then.
   */
  release(): Promise<void>;
}

/** The guard, then the default transport: both before anything of the project is imported. */
export function prepareLoadProcess(options: LoadProcessOptions): PreparedLoadProcess {
  const guard = installTargetGuard({ targets: options.targets, environment: options.environment, onRefused: options.onRefused });
  // The agent is perf's own: it depends on undici directly, so the default never rests on what happens to resolve.
  const agent = options.transport === "undici" ? new undici.Agent() : undefined;
  let restoreTransport: () => void = () => undefined;
  try {
    if (agent) restoreTransport = installDefaultTransport(() => createUndiciTransport({ dispatcher: agent }));
  } catch (error) {
    guard.uninstall();
    throw error;
  }
  let released: Promise<void> | undefined;
  const release = async (): Promise<void> => {
    // A `fetch` abandoned by the grace is not this process's client: it is cancelled, so nothing it holds keeps the
    // process open.
    guard.abandon();
    restoreTransport();
    try {
      if (agent) await options.endAgent(agent);
    } finally {
      guard.uninstall();
    }
  };
  return {
    release: () => (released ??= release()),
  };
}

/**
 * Prepares the process, then registers its features: a registration that throws puts the process back before its error
 * is thrown. Otherwise the caller releases what is prepared, once the load is over.
 */
export async function prepareAndRegister(
  options: LoadProcessOptions,
  register: RegisterFeaturesOptions
): Promise<{ readonly prepared: PreparedLoadProcess; readonly registered: RegisteredFeatures }> {
  const prepared = prepareLoadProcess(options);
  try {
    return { prepared, registered: await registerFeatures(register) };
  } catch (error) {
    await prepared.release();
    throw error;
  }
}
