/**
 * A load's groups (design performance-mode §17.1, D-220): named sets of the load's scenarios, each with a model, a
 * start and a warm-up of its own, run side by side. This reads them from `perf.groups`, gives each its scenarios,
 * checks the ceilings against what they ask for together over time, and says them in the load's header.
 */
import { DiagnosticError } from "@autometa/errors";
import { createTagMatcher } from "@autometa/project";
import { perfDurationMs, type PerfConfig } from "@autometa/config";

import { UsageError } from "../commands/run";
import {
  driverModel,
  formatClock,
  formatDuration,
  lengthOf,
  limitsOf,
  refuse,
  type LoadLimits,
  type ModelOverrides,
} from "./model";
import { warmUpModel } from "./run-load";
import type { LoadModel } from "./model";
import type { Stage } from "./schedule";
import type { WeightedScenario } from "./selection";
import { mostWorkers } from "./split";

/** A scenario of the load is selected by no group or by two, or a group selects none. Exit code 2. */
export const AM3610 = "AM3610";

/** A group as the load runs it. */
export interface LoadGroup {
  readonly name: string;
  /** The tag expression that selects its scenarios. */
  readonly select: string;
  readonly model: LoadModel;
  /** When it starts, on the load's clock; it warms up from then. */
  readonly startAtMs: number;
  /** How long it warms up, unmeasured, before its measured schedule begins; 0 for none. */
  readonly warmUpMs: number;
}

/** A group with the scenarios it takes, and their weights within it. */
export type AssignedGroup = LoadGroup & { readonly mix: readonly WeightedScenario[] };

/** The most the groups ask for together. */
export interface LoadPeak {
  readonly vus: number;
  /** When the users are first that many. */
  readonly vusAtMs: number;
  /** Arrivals a second; 0 with no open group. */
  readonly rate: number;
}

export interface ResolvedLoadGroups {
  /** In the order config declares them. */
  readonly groups: readonly LoadGroup[];
  readonly limits: LoadLimits;
  readonly peak: LoadPeak;
  /** When the last group's schedule ends, on the load's clock; absent when one has no planned length. */
  readonly endMs?: number;
}

/** The part of `perf` this reads. */
export type PerfGroupsSource = {
  readonly groups?: PerfConfig["groups"];
  readonly limits?: PerfConfig["limits"];
  readonly warmUp?: PerfConfig["warmUp"];
};

/** Something a group asks for over `[from, to)`, moving from `start` to `end`. */
interface Ask {
  readonly group: string;
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly end: number;
}

const valueAt = (ask: Ask, t: number): number =>
  ask.start === ask.end ? ask.start : ask.start + ((ask.end - ask.start) * (t - ask.from)) / (ask.to - ask.from);

/** The highest sum of the asks at any moment, the first moment it is reached, and who asks then. */
function peakOf(asks: readonly Ask[]): { value: number; atMs: number; groups: string[] } {
  let peak = { value: 0, atMs: 0, groups: [] as string[] };
  // A sum of straight lines is highest where one of them begins or ends: just after it, or just before.
  const moments = [...new Set(asks.flatMap((ask) => [ask.from, ask.to]).filter(Number.isFinite))].sort((a, b) => a - b);
  for (const t of moments) {
    for (const asking of [asks.filter((ask) => ask.from <= t && t < ask.to), asks.filter((ask) => ask.from < t && t <= ask.to)]) {
      const present = asking.map((ask) => ({ group: ask.group, value: valueAt(ask, t) })).filter((each) => each.value > 0);
      const value = present.reduce((sum, each) => sum + each.value, 0);
      if (value > peak.value + 1e-9) peak = { value, atMs: t, groups: present.map((each) => each.group) };
    }
  }
  return peak;
}

/** An open model's arrival rate over time, from `fromMs`. */
function rateAsks(group: string, stages: readonly Stage[], fromMs: number): Ask[] {
  let from = fromMs;
  return stages.map((stage) => {
    const ask = { group, from, to: from + stage.durationMs, start: stage.from, end: stage.to };
    from = ask.to;
    return ask;
  });
}

/** When a group's measured schedule is due to begin. */
export const measuredFromMs = (group: LoadGroup): number => group.startAtMs + group.warmUpMs;

const namesOf = (names: readonly string[]): string =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1] as string}`;

const asking = (groups: readonly string[]): string => `the ${namesOf(groups)} ${groups.length > 1 ? "groups" : "group"}`;

/** `perf.groups` as the load runs them, or a refusal: AM3602 when together they pass a limit at some moment. */
export function resolveLoadGroups(perf: PerfGroupsSource, overrides: ModelOverrides = {}): ResolvedLoadGroups {
  // The command hands over all its options: only the four that set a model count.
  if ([overrides.vus, overrides.rate, overrides.duration, overrides.iterations].some((each) => each !== undefined)) {
    throw new UsageError(
      "--vus, --rate, --duration and --iterations set perf.model; this environment's load has perf.groups, each with a " +
        "model of its own. Change the group's model in the config."
    );
  }
  const groups = Object.entries(perf.groups ?? {}).map(([name, group]): LoadGroup => {
    const warmUp = group.warmUp ?? perf.warmUp;
    return {
      name,
      select: group.select,
      model: driverModel(group.model),
      startAtMs: group.startAt !== undefined ? perfDurationMs(group.startAt) : 0,
      warmUpMs: warmUp !== undefined ? perfDurationMs(warmUp) : 0,
    };
  });
  const limits = limitsOf(perf.limits);

  // A group asks for its users, and its rate, from its start (its warm-up loads the target too) until its schedule ends.
  const endOf = (group: LoadGroup): number => measuredFromMs(group) + (lengthOf(group.model) ?? Number.POSITIVE_INFINITY);
  const users = peakOf(
    groups.map((group) => {
      const count = mostWorkers(group.model);
      return { group: group.name, from: group.startAtMs, to: endOf(group), start: count, end: count };
    })
  );
  if (users.value > limits.vus) {
    refuse(`${users.value} virtual users at ${formatClock(users.atMs)} (${asking(users.groups)})`, String(limits.vus), "vus");
  }
  const rate = peakOf(
    groups.flatMap((group) => {
      if (group.model.kind !== "open") return [];
      const warmUp = warmUpModel(group.model, group.warmUpMs);
      return [
        ...(warmUp.kind === "open" ? rateAsks(group.name, warmUp.stages, group.startAtMs) : []),
        ...rateAsks(group.name, group.model.stages, measuredFromMs(group)),
      ];
    })
  );
  const arrivals = Math.round(rate.value * 100) / 100;
  if (rate.value > limits.rate + 1e-9) {
    refuse(`${arrivals} arrivals a second at ${formatClock(rate.atMs)} (${asking(rate.groups)})`, String(limits.rate), "rate");
  }
  let last: { group: string; endMs: number } | undefined;
  for (const group of groups) {
    const endMs = measuredFromMs(group) + (lengthOf(group.model) ?? 0);
    if (!last || endMs > last.endMs) last = { group: group.name, endMs };
  }
  if (last && last.endMs > limits.durationMs) {
    refuse(`${formatDuration(last.endMs)} until its last group, ${last.group}, ends`, formatDuration(limits.durationMs), "duration");
  }
  const planned = groups.every((group) => lengthOf(group.model) !== undefined);
  return {
    groups,
    limits,
    peak: { vus: users.value, vusAtMs: users.atMs, rate: arrivals },
    ...(planned && last ? { endMs: last.endMs } : {}),
  };
}

const ungrouped = (message: string): DiagnosticError => new DiagnosticError(AM3610, message, { exitCode: 2 });

/**
 * Gives each group the scenarios its expression selects of the load's (PF46), and refuses a load where a scenario is in
 * two groups (its figures are one entry, so it cannot run under two models) or in none (it would drop out unseen), or
 * a group has nothing to run.
 */
export function assignGroups(groups: readonly LoadGroup[], mix: readonly WeightedScenario[]): AssignedGroup[] {
  const matchers = groups.map((group) => ({ group, selects: createTagMatcher(group.select, `perf.groups.${group.name}.select`) }));
  const taken = new Map<string, WeightedScenario[]>(groups.map((group) => [group.name, []]));
  for (const weighted of mix) {
    const { fullName, uri, tags } = weighted.scenario;
    const named = `"${fullName}"${uri === undefined ? "" : ` (${uri})`}`;
    const [first, second] = matchers.filter((each) => each.selects(tags)).map((each) => each.group.name);
    if (second !== undefined) {
      throw ungrouped(
        `${named} is selected by two groups, "${first as string}" and "${second}". A scenario runs in one group: change a ` +
          "select, or the scenario's tags, so that only one takes it."
      );
    }
    if (first === undefined) {
      throw ungrouped(
        `No group selects ${named}, a scenario of the load. Every scenario of the load runs in a group: give it a tag a ` +
          "group's select takes, or narrow the load with --tags."
      );
    }
    taken.get(first)?.push(weighted);
  }
  return groups.map((group) => {
    const scenarios = taken.get(group.name) ?? [];
    if (scenarios.length === 0) {
      throw ungrouped(
        `The "${group.name}" group selects no scenario of the load (select: "${group.select}"). Give a scenario of the ` +
          "load a tag it selects, or remove the group."
      );
    }
    return { ...group, mix: scenarios };
  });
}

const plural = (count: number, one: string): string => `${count} ${count === 1 ? one : `${one}s`}`;

/**
 * A group's model in the header: what it runs, when it starts and, after a warm-up, when it is measured from, for how
 * long, and on how many users.
 */
function describeGroup(group: LoadGroup): string {
  const { model } = group;
  const when = [
    `starts ${formatClock(group.startAtMs)}`,
    ...(group.warmUpMs > 0 ? [`measured from ${formatClock(measuredFromMs(group))}`] : []),
  ];
  if (model.kind === "closed") {
    const length = [
      ...(model.iterations !== undefined ? [`${model.iterations} iterations each`] : []),
      ...(model.durationMs !== undefined ? [`for ${formatDuration(model.durationMs)}`] : []),
    ].join(" or ");
    const pacing = model.pacingMs !== undefined ? `, an iteration every ${formatDuration(model.pacingMs)}` : "";
    return [`closed, ${plural(model.vus, "user")}${pacing}`, ...when, ...(length ? [length] : [])].join(" · ");
  }
  const upTo = `(up to ${plural(model.maxVus, "user")})`;
  const [only] = model.stages;
  if (model.stages.length === 1 && only && only.from === only.to) {
    return `${[`open, ${only.to} a second`, ...when, `for ${formatDuration(only.durationMs)}`].join(" · ")} ${upTo}`;
  }
  const stages = model.stages
    .map((stage) =>
      stage.from === stage.to
        ? `${stage.to} a second for ${formatDuration(stage.durationMs)}`
        : `${stage.from} → ${stage.to} a second over ${formatDuration(stage.durationMs)}`
    )
    .join(" then ");
  return `${[`open, ${stages}`, ...when].join(" · ")} ${upTo}`;
}

/** The `Groups:` block of the header: one line a group. */
export function groupHeaderLines(groups: readonly AssignedGroup[]): string[] {
  return groups.map(
    (group, at) =>
      `${at === 0 ? "Groups: " : "        "}${group.name} · ${describeGroup(group)} · ${plural(group.mix.length, "scenario")}`
  );
}

/** The header's ceilings, at the groups' peak. */
export function groupLimitsLine({ peak, limits, endMs }: ResolvedLoadGroups): string {
  return [
    `Limits: ${peak.vus} of ${limits.vus} users at the peak (${formatClock(peak.vusAtMs)})`,
    ...(peak.rate > 0 ? [`${peak.rate} of ${limits.rate} a second`] : []),
    endMs === undefined ? formatDuration(limits.durationMs) : `${formatDuration(endMs)} of ${formatDuration(limits.durationMs)}`,
  ].join(", ");
}

/**
 * The seed of a group's picks (PF50): from the worker's seed and the group's name alone (FNV-1a), so adding or changing
 * one group never changes another group's sequence.
 */
export function groupSeed(seed: number, name: string): number {
  const text = `${seed}\u0000${name}`;
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at += 1) {
    hash ^= text.charCodeAt(at);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
