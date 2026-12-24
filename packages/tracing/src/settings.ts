import { sharedState } from "@autometa/errors";

import { credentialHeaderNames, exportTarget, serviceName } from "./environment";
import { startExport, stopExport } from "./recorder";

/** The part of the config's `tracing` block that says what a request carries. */
export interface TracingConfig {
  /**
   * Whether every HTTP client sends trace context.
   *
   * Default: `false`, and `true` when `export` is on.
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
  /**
   * Whether the run's own spans (scenarios, steps, hooks and requests) are sent to a trace backend, over OTLP/HTTP.
   * `true` takes the endpoint and headers from the standard `OTEL_EXPORTER_OTLP_*` variables.
   *
   * Default: `false`.
   */
  readonly export?: boolean | TracingExportConfig | undefined;
}

/** Where the run's spans go, when the config says so itself. */
export interface TracingExportConfig {
  /**
   * The URL spans are posted to, such as `http://localhost:4318/v1/traces`.
   *
   * Default: from `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` or `OTEL_EXPORTER_OTLP_ENDPOINT`, else
   * `http://localhost:4318/v1/traces`.
   */
  readonly endpoint?: string | undefined;
  /**
   * Headers sent with every export. Added to the ones the environment names, and taken before them.
   *
   * Default: none.
   */
  readonly headers?: Readonly<Record<string, string>> | undefined;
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
const state = sharedState<SettingsState>("@autometa/tracing/settings", 1, "@autometa/tracing");

interface SettingsState {
  settings: TracingSettings;
  /** The config's credential headers have been warned about, which happens once in a process. */
  warned?: boolean;
}

const holder = (): SettingsState => state.getOrCreate(() => ({ settings: OFF }));

/** The code of the warning for a credential written in `tracing.export.headers`. */
export const CONFIG_CREDENTIAL_CODE = "AM4602";

const warnCredentialHeaders = (headers: Readonly<Record<string, string>> | undefined): void => {
  const names = credentialHeaderNames(headers);
  if (names.length === 0 || holder().warned) {
    return;
  }
  holder().warned = true;
  process.emitWarning(
    `${CONFIG_CREDENTIAL_CODE}: tracing.export.headers names ${names.join(", ")}, which reads as a credential. The ` +
      `resolved config is written to the project's cache folder: put the header in OTEL_EXPORTER_OTLP_HEADERS instead.`,
    { type: "AutometaTracingWarning", code: CONFIG_CREDENTIAL_CODE }
  );
};

/** What a runtime knows of its run, for the spans it exports. */
export interface TracingRun {
  /** The run's id. Default: none. */
  readonly runId?: string;
  /** The config environment the run uses. Default: none. */
  readonly environment?: string;
  /**
   * Whether to warn about the config (AM4602). Default: `true`. A process another one started passes `false`: that one
   * has said it.
   */
  readonly warnings?: boolean;
}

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
export function registerTracing(config: TracingConfig | undefined, run: TracingRun = {}): void {
  const target = config?.export;
  const on = target !== undefined && target !== false;
  const settings: TracingSettings =
    config === undefined
      ? OFF
      : Object.freeze({
          propagate: config.propagate ?? on,
          sample: config.sample ?? 1,
          baggage: config.baggage === true,
          ...(run.runId === undefined ? {} : { runId: run.runId }),
        });
  holder().settings = settings;
  if (!on) {
    stopExport();
    return;
  }
  if (target !== true && run.warnings !== false) {
    warnCredentialHeaders(target.headers);
  }
  startExport({
    target: exportTarget(target === true ? {} : target, process.env),
    serviceName: serviceName(process.env),
    sample: settings.sample,
    ...(run.runId === undefined ? {} : { runId: run.runId }),
    ...(run.environment === undefined ? {} : { environment: run.environment }),
  });
}

/** The settings in force: tracing is off until a config has been registered. */
export const tracingSettings = (): TracingSettings => holder().settings;

/** Turns tracing off again. For tests, and for a host that loads another project. */
export const clearTracing = (): void => {
  holder().settings = OFF;
  delete holder().warned;
  stopExport();
};
