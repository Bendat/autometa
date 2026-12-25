/**
 * The load's model as the driver runs it (design performance-mode PF5-PF7, PF34 lock 4): `perf.model` from the
 * environment, with what the command line overrides, in milliseconds and stages, checked against the environment's
 * `perf.limits` (default 100 virtual users, 200 arrivals a second, 15 minutes). A load above a limit does not start.
 */
import { perfDurationMs, type PerfConfig } from "@autometa/config";
import { DiagnosticError } from "@autometa/errors";

import { UsageError } from "../commands/run";
import type { ArrivalShare, Stage } from "./schedule";

/** A model as the driver runs it: a closed model's users, or an open model's stages, in milliseconds. */
export type LoadModel =
  | { readonly kind: "closed"; readonly vus: number; readonly iterations?: number; readonly durationMs?: number; readonly pacingMs?: number }
  | {
      readonly kind: "open";
      readonly stages: readonly Stage[];
      readonly maxVus: number;
      readonly maxQueued?: number;
      /** A worker's part of a load shared between workers: which of the schedule's arrivals it sends (PF38). */
      readonly share?: ArrivalShare;
    };

/** The load asks for more than its limits allow. Exit code 2. */
export const AM3602 = "AM3602";

/** The ceilings when the environment sets none (Q-189 item 1). */
export const DEFAULT_LIMITS = { vus: 100, rate: 200, durationMs: 15 * 60_000 } as const;

/** What the command line may override: `--vus`, `--rate`, `--duration`, `--iterations`. */
export interface ModelOverrides {
  readonly vus?: number;
  readonly rate?: number;
  readonly duration?: number | string;
  readonly iterations?: number;
}

/** A model as config declares it: `perf.model`, or a group's. */
export type ConfiguredModel = NonNullable<PerfConfig["model"]>;

/** The part of `perf` this reads. */
export type PerfModelSource = Pick<PerfConfig, "model"> & { readonly limits?: PerfConfig["limits"]; readonly warmUp?: PerfConfig["warmUp"] };

/** The ceilings a load is checked against, in ms for the duration. */
export interface LoadLimits {
  readonly vus: number;
  readonly rate: number;
  readonly durationMs: number;
}

export interface ResolvedLoadModel {
  readonly model: LoadModel;
  /** How long the model runs unmeasured first; 0 for none. */
  readonly warmUpMs: number;
  /** The ceilings the load was checked against. */
  readonly limits: LoadLimits;
}

/** A moment of a load's clock as `m:ss`: `1:05`. */
export const formatClock = (ms: number): string => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** `90000` as `1m 30s`: the largest units, the zero ones left out. */
export const formatDuration = (ms: number): string => {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const parts: string[] = [];
  let seconds = Math.round(ms / 1000);
  for (const [unit, size] of [["h", 3600], ["m", 60]] as const) {
    if (seconds >= size) {
      parts.push(`${Math.floor(seconds / size)}${unit}`);
      seconds %= size;
    }
  }
  if (seconds > 0) parts.push(`${seconds}s`);
  return parts.join(" ");
};

const stagesOf = (stages: ReadonlyArray<{ readonly duration: number | string; readonly target: number }>): Stage[] => {
  let from = 0;
  return stages.map(({ duration, target }) => {
    const stage = { durationMs: perfDurationMs(duration), from, to: target };
    from = target;
    return stage;
  });
};

const closedModel = (model: Extract<ConfiguredModel, { kind: "closed" }>, overrides: ModelOverrides): LoadModel => {
  if (overrides.rate !== undefined) {
    throw new UsageError(
      "--rate sets an open model's arrivals; this environment's perf.model is closed. Use --vus, --iterations or --duration."
    );
  }
  // The command line's length replaces the config's: --iterations or --duration, whichever was typed.
  const typed = overrides.iterations !== undefined || overrides.duration !== undefined;
  const iterations = typed ? overrides.iterations : model.iterations;
  const duration = typed ? overrides.duration : model.duration;
  return {
    kind: "closed",
    vus: overrides.vus ?? model.vus,
    ...(iterations !== undefined ? { iterations } : {}),
    ...(duration !== undefined ? { durationMs: perfDurationMs(duration) } : {}),
    ...(model.pacing !== undefined ? { pacingMs: perfDurationMs(model.pacing) } : {}),
  };
};

const openModel = (model: Extract<ConfiguredModel, { kind: "open" }>, overrides: ModelOverrides): LoadModel => {
  if (overrides.iterations !== undefined) {
    throw new UsageError(
      "--iterations sets a closed model's length; this environment's perf.model is open. Use --rate, --duration or --vus."
    );
  }
  if (overrides.duration !== undefined && overrides.rate === undefined && model.stages !== undefined) {
    throw new UsageError("--duration needs --rate here: this environment's perf.model has stages, which set their own length.");
  }
  const steady = (rate: number, duration: number | string): Stage[] => [{ durationMs: perfDurationMs(duration), from: rate, to: rate }];
  const total = (stages: readonly Stage[]) => stages.reduce((sum, stage) => sum + stage.durationMs, 0);
  const configured = model.stages !== undefined ? stagesOf(model.stages) : steady(model.rate ?? 0, model.duration ?? 0);
  const stages =
    overrides.rate !== undefined || overrides.duration !== undefined
      ? steady(overrides.rate ?? (model.rate as number), overrides.duration ?? model.duration ?? total(configured))
      : configured;
  return { kind: "open", stages, maxVus: overrides.vus ?? model.maxVus };
};

/** A configured model as the driver runs it: times in ms, an open model's rate and stages as ramps. */
export const driverModel = (model: ConfiguredModel, overrides: ModelOverrides = {}): LoadModel =>
  model.kind === "closed" ? closedModel(model, overrides) : openModel(model, overrides);

/** How long a model's schedule is, when it says. */
export const lengthOf = (model: LoadModel): number | undefined =>
  model.kind === "closed" ? model.durationMs : model.stages.reduce((sum, stage) => sum + stage.durationMs, 0);

export const refuse = (asked: string, limit: string, key: string): never => {
  throw new DiagnosticError(
    AM3602,
    `The load asks for ${asked}, above its limit of ${limit}. Raise environments.<name>.perf.limits.${key} if the target can take it.`,
    { exitCode: 2 }
  );
};

export const limitsOf = (limits: PerfConfig["limits"]): LoadLimits => ({
  vus: limits?.vus ?? DEFAULT_LIMITS.vus,
  rate: limits?.rate ?? DEFAULT_LIMITS.rate,
  durationMs: limits?.duration !== undefined ? perfDurationMs(limits.duration) : DEFAULT_LIMITS.durationMs,
});

/** The model the driver runs, or a refusal: a usage error for an override that does not fit, AM3602 above a limit. */
export function resolveLoadModel(perf: PerfModelSource, overrides: ModelOverrides = {}): ResolvedLoadModel {
  // The config takes `model` or `groups`; a load with groups is resolved by `resolveLoadGroups`.
  if (perf.model === undefined) {
    throw new RangeError("perf declares no model");
  }
  const model = driverModel(perf.model, overrides);
  const limits = limitsOf(perf.limits);
  const vus = model.kind === "closed" ? model.vus : model.maxVus;
  if (vus > limits.vus) refuse(`${vus} virtual users`, String(limits.vus), "vus");
  if (model.kind === "open") {
    const peak = Math.max(...model.stages.flatMap((stage) => [stage.from, stage.to]));
    if (peak > limits.rate) refuse(`${peak} arrivals a second`, String(limits.rate), "rate");
  }
  // The warm-up loads the target too, so it counts toward the length.
  const warmUpMs = perf.warmUp !== undefined ? perfDurationMs(perf.warmUp) : 0;
  const length = lengthOf(model);
  // With no length of its own, a load is stopped at the limit as it runs; its warm-up alone may not pass it.
  if ((length ?? 0) + warmUpMs > limits.durationMs) {
    const long = formatDuration((length ?? 0) + warmUpMs);
    const asked = warmUpMs === 0 ? long : `${long} ${length === undefined ? "of warm-up" : "with its warm-up"}`;
    refuse(asked, formatDuration(limits.durationMs), "duration");
  }
  return { model, warmUpMs, limits };
}

/** The model in one line, for the header a load prints before it starts. */
export function describeModel(model: LoadModel): string {
  if (model.kind === "closed") {
    const length = [
      ...(model.iterations !== undefined ? [`${model.iterations} iterations each`] : []),
      ...(model.durationMs !== undefined ? [`for ${formatDuration(model.durationMs)}`] : []),
    ].join(" or ");
    const pacing = model.pacingMs !== undefined ? `, an iteration every ${formatDuration(model.pacingMs)}` : "";
    return `closed: ${model.vus} virtual users${length.startsWith("for") ? " " : ", "}${length}${pacing}`;
  }
  const stages = model.stages
    .map((stage) =>
      stage.from === stage.to
        ? `${stage.to}/s for ${formatDuration(stage.durationMs)}`
        : `${stage.from} → ${stage.to}/s over ${formatDuration(stage.durationMs)}`
    )
    .join(", ");
  return `open: ${stages}, on up to ${model.maxVus} virtual users`;
}
