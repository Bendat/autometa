import { resolve as resolvePath } from "node:path";

import type { Command } from "commander";
import { DiagnosticError } from "@autometa/errors";
import { formatDiagnostic, loadProject } from "@autometa/project";
import type { FetchTracesOptions, FetchTracesResult, TraceSourceConfig } from "@autometa/traces-fetch";

import { registerRunSecrets } from "../env/secrets";
import { lowerDecoratedSource } from "../loaders/decorated-source";
import { reportCommandError } from "../utils/report-command-error";

/** The code for `traces fetch` with no `tracing.source` in the config. */
export const AM4603 = "AM4603";
/** The code for "`@autometa/traces-fetch` is not installed". */
export const AM4604 = "AM4604";
/** The code for an option of `traces fetch` that cannot be used. */
export const AM4608 = "AM4608";

/** Where `autometa run --format messages` writes when it is given no path. */
const DEFAULT_STREAM = "reports/run.ndjson";

export interface TracesFetchOptions {
  readonly cwd?: string;
  /** `-c`: an explicit config file, relative to `cwd`. */
  readonly configPath?: string;
  /** `-e`: the profile. */
  readonly environment?: string;
  /** `--messages`: run streams, relative to `cwd`. Each is rewritten with its traces. Default `reports/run.ndjson`. */
  readonly messages?: readonly string[];
  /** `--scope failed|all`. */
  readonly scope?: string;
  /** `--wait 60s`. */
  readonly wait?: string;
  /** `--max-traces`. */
  readonly maxTraces?: string;
  /** `--max-spans`. */
  readonly maxSpans?: string;
  /** `--logs`, over `tracing.logs`. */
  readonly logs?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}

export interface TracesFetchOutcome {
  /** 0, also when some traces were missing; 1 when every trace asked for failed. */
  readonly exitCode: number;
  /** What the command prints on stdout. */
  readonly stdout: readonly string[];
  /** Config warnings, for stderr. */
  readonly stderr: readonly string[];
}

type FetchModule = typeof import("@autometa/traces-fetch");

const optionError = (option: string, takes: string): DiagnosticError =>
  new DiagnosticError(AM4608, `${option} takes ${takes}.`, { exitCode: 2 });

const UNITS: Readonly<Record<string, number>> = { ms: 1, s: 1000, m: 60_000 };

/** `--wait` in milliseconds. */
export const waitMs = (text: string): number => {
  const [, amount, unit] = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m)\s*$/.exec(text) ?? [];
  if (amount === undefined || unit === undefined) {
    throw optionError("--wait", "a duration such as 500ms, 60s or 2m");
  }
  return Number(amount) * (UNITS[unit] as number);
};

const count = (option: string, text: string): number => {
  if (!/^\s*[1-9]\d*\s*$/.test(text)) {
    throw optionError(option, "a whole number, 1 or more");
  }
  return Number(text);
};

const scopeOf = (text: string): "failed" | "all" => {
  if (text !== "failed" && text !== "all") {
    throw optionError("--scope", "failed or all");
  }
  return text;
};

/**
 * `@autometa/traces-fetch` is an optional peer: only a project that fetches traces needs it. A missing package is AM4604
 * with exit code 2; any other failure to load it is passed on as it is.
 */
export const loadTracesFetch = async (
  importModule: () => Promise<FetchModule> = () => import("@autometa/traces-fetch")
): Promise<FetchModule> => {
  try {
    return await importModule();
  } catch (error) {
    const code = (error as { code?: unknown } | undefined)?.code;
    const message = error instanceof Error ? error.message : "";
    if ((code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND") && message.includes("@autometa/traces-fetch")) {
      throw new DiagnosticError(
        AM4604,
        "autometa traces fetch needs @autometa/traces-fetch, which is not installed. Add it to the project, for example: pnpm add -D @autometa/traces-fetch",
        { exitCode: 2 }
      );
    }
    throw error;
  }
};

const summaryLine = (result: FetchTracesResult, scope: "failed" | "all"): string => {
  const { found, partial, error } = result.counts;
  const parts = [
    [found, "found"],
    [partial, "partial"],
    [result.counts["not-found"], "not found"],
    [result.counts["not-sampled"], "not sampled"],
    [error, error === 1 ? "error" : "errors"],
  ]
    .filter(([number]) => number !== 0)
    .map(([number, label]) => `${number} ${label}`);
  const held = result.kept > 0 ? `, ${result.kept} already there` : "";
  if (parts.length > 0) {
    return `Traces: ${parts.join(", ")}${held}.`;
  }
  if (result.seen === 0) {
    return "No traces to fetch: no recorded request carries one. Requests are recorded by httpClient, or a client with ledgerPlugin(), in a run with tracing.propagate on.";
  }
  if (result.kept === 0 && scope === "failed") {
    return "No traces to fetch: no failed scenario recorded a request. --scope all fetches for every scenario.";
  }
  return `No traces to fetch${held}.`;
};

/**
 * Fetches the server spans of a run's traces from the source the config names, and writes them into the run's streams.
 * The project's env is read first, so that what it declares secret is masked in what is written.
 */
export async function tracesFetch(options: TracesFetchOptions = {}): Promise<TracesFetchOutcome> {
  const cwd = resolvePath(options.cwd ?? process.cwd());
  const env = options.env ?? process.env;
  const chosen: Pick<FetchTracesOptions, "scope" | "waitMs" | "maxTraces" | "maxSpans"> = {
    ...(options.scope === undefined ? {} : { scope: scopeOf(options.scope) }),
    ...(options.wait === undefined ? {} : { waitMs: waitMs(options.wait) }),
    ...(options.maxTraces === undefined ? {} : { maxTraces: count("--max-traces", options.maxTraces) }),
    ...(options.maxSpans === undefined ? {} : { maxSpans: count("--max-spans", options.maxSpans) }),
  };

  const loaded = await loadProject({
    cwd,
    ...(options.configPath?.trim() ? { config: options.configPath } : {}),
    ...(options.environment?.trim() ? { profile: options.environment } : {}),
    env,
    definitions: true,
    transformSource: lowerDecoratedSource,
    mode: "introspect",
    detectors: "warn",
    writable: [],
    fingerprints: false,
    features: false,
  });
  const tracing = (loaded.resolved as { tracing?: { source?: TraceSourceConfig; attributes?: string[]; logs?: boolean } })
    .tracing;
  if (tracing?.source === undefined) {
    throw new DiagnosticError(
      AM4603,
      'There is no trace source to fetch from. Set tracing.source in the config, for example { otlp: { url: "http://localhost:16686/api/v3/traces/{traceId}" } }.',
      { exitCode: 2 }
    );
  }
  registerRunSecrets(loaded, env);

  const { fetchTraces, loadTraceSource } = await loadTracesFetch();
  const source = await loadTraceSource(tracing.source, loaded.root);
  const result = await fetchTraces({
    files: (options.messages?.length ? options.messages : [DEFAULT_STREAM]).map((file) => resolvePath(cwd, file)),
    source,
    ...chosen,
    ...(tracing.attributes ? { attributes: tracing.attributes } : {}),
    logs: options.logs ?? tracing.logs ?? false,
  });
  const stdout = [summaryLine(result, chosen.scope ?? "failed")];
  if (result.capped > 0) {
    stdout.push(`${result.capped} more ${result.capped === 1 ? "trace" : "traces"} not fetched (cap ${chosen.maxTraces ?? 20}).`);
  }
  return {
    exitCode: result.exitCode,
    stdout,
    stderr: (loaded.input.diagnostics ?? [])
      .filter((entry) => entry.severity === "warning")
      .map((entry) => formatDiagnostic(entry)),
  };
}

export function registerTracesCommand(program: Command): Command {
  const traces = program.command("traces").description("Work with the traces a run's requests started");
  traces
    .command("fetch")
    .description("Fetch your services' spans for a run's traces and keep them in its Messages stream, for the report")
    .option("--messages <files...>", `Run stream(s) written with \`autometa run --format messages:<file>\` (default: ${DEFAULT_STREAM})`)
    .option("--scope <which>", "The attempts to fetch for: failed (default) or all")
    .option("--wait <duration>", "How long to wait for the backend to have the traces (default: 60s)")
    .option("--max-traces <number>", "The most traces to fetch (default: 20)")
    .option("--max-spans <number>", "The most spans kept of one trace (default: 200)")
    .option("--logs", "Also keep each trace's warning and error log lines, when the source has them")
    .option("-c, --config <path>", "Path to Autometa config file (e.g. autometa.config.ts)")
    .option("-e, --environment <environment>", "Select config environment")
    .action(
      async (flags: {
        messages?: string[];
        scope?: string;
        wait?: string;
        maxTraces?: string;
        maxSpans?: string;
        logs?: boolean;
        config?: string;
        environment?: string;
      }) => {
        try {
          const { config, ...rest } = flags;
          const outcome = await tracesFetch({ ...rest, ...(config ? { configPath: config } : {}) });
          for (const line of outcome.stderr) {
            // eslint-disable-next-line no-console -- CLI diagnostics, on stderr so stdout stays parseable
            console.error(line);
          }
          for (const line of outcome.stdout) {
            // eslint-disable-next-line no-console -- the command's output
            console.log(line);
          }
          process.exitCode = outcome.exitCode;
        } catch (error) {
          reportCommandError(error);
        }
      }
    );
  return traces;
}
