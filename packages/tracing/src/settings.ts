import { sharedState } from "@autometa/errors";

/** The part of the config's `tracing` block that says what a request carries. */
export interface TracingConfig {
  /**
   * Whether every HTTP client sends trace context.
   *
   * Default: `false`.
   */
  readonly propagate?: boolean | undefined;
  /**
   * The share of traces sent with the sampled flag, from 0 to 1, decided once for each trace.
   *
   * Default: `1`.
   */
  readonly sample?: number | undefined;
  /**
   * Whether requests also carry `baggage` naming the run and the scenario.
   *
   * Default: `false`.
   */
  readonly baggage?: boolean | undefined;
}

/** The settings in force in this process. */
export interface TracingSettings {
  readonly propagate: boolean;
  readonly sample: number;
  readonly baggage: boolean;
  /** The run's id, for `autometa.run` in baggage. */
  readonly runId?: string;
}

const OFF: TracingSettings = Object.freeze({ propagate: false, sample: 1, baggage: false });

/**
 * Shared state (D-114), so the settings a runtime registers reach every copy of `@autometa/http`. A change to the shape
 * raises its version.
 */
const state = sharedState<{ settings: TracingSettings }>("@autometa/tracing/settings", 1, "@autometa/tracing");

const holder = (): { settings: TracingSettings } => state.getOrCreate(() => ({ settings: OFF }));

/**
 * Puts a config's `tracing` block in force, replacing what was registered before: with none, tracing is off. Each
 * runtime calls it with the run's resolved config, so a client needs no code of its own to take part.
 *
 * @example
 * ```ts
 * import { registerTracing } from "@autometa/tracing";
 *
 * registerTracing({ propagate: true }, { runId: "k3j9q2m0x4a1b" });
 * ```
 */
export function registerTracing(config: TracingConfig | undefined, run: { readonly runId?: string } = {}): void {
  holder().settings =
    config === undefined
      ? OFF
      : Object.freeze({
          propagate: config.propagate === true,
          sample: config.sample ?? 1,
          baggage: config.baggage === true,
          ...(run.runId === undefined ? {} : { runId: run.runId }),
        });
}

/** The settings in force: tracing is off until a config has been registered. */
export const tracingSettings = (): TracingSettings => holder().settings;

/** Turns tracing off again. For tests, and for a host that loads another project. */
export const clearTracing = (): void => {
  holder().settings = OFF;
};
