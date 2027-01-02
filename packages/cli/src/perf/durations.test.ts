/**
 * Every duration under `perf` reads the same way. The fields are found by walking the config's schema, so a new one
 * cannot be added without being read here: an unknown leaf fails the first test.
 */
import {
  PartialExecutorConfigSchema,
  PERF_BOUND_FIELD,
  PERF_DURATION_FIELD,
  readPerfBound,
  readPerfPeriods,
  type PerfConfig,
} from "@autometa/config";
import { describe, expect, it } from "vitest";

import { resolveLoadGroups } from "./groups";
import { resolveLoadModel } from "./model";
import { graceMsOf } from "./run-load";

/** The parts of a zod schema the walk reads. */
interface Schema {
  readonly _def: {
    readonly typeName: string;
    readonly description?: string;
    readonly innerType?: Schema;
    readonly schema?: Schema;
    readonly valueType?: Schema;
    readonly type?: Schema;
    readonly options?: readonly Schema[];
  };
  readonly shape?: Readonly<Record<string, Schema>>;
}

type LeafKind = "duration" | "bound" | "other";

/** Every value `perf` can hold, by its path (`*` a name, `[]` an entry), and what the schema says it is. */
function leavesOf(schema: Schema, path: readonly string[], into = new Map<string, LeafKind>()): Map<string, LeafKind> {
  const { typeName, description, innerType, schema: refined, valueType, type, options } = schema._def;
  const leaf = (kind: LeafKind): void => {
    const at = path.join(".");
    if (kind !== "other" || !into.has(at)) into.set(at, kind);
  };
  if (description === PERF_DURATION_FIELD) leaf("duration");
  else if (description === PERF_BOUND_FIELD) {
    leaf("bound");
    // The object form holds the stop rule's times.
    for (const option of options ?? []) if (option.shape) leavesOf(option, path, into);
  } else if (innerType) leavesOf(innerType, path, into);
  else if (refined) leavesOf(refined, path, into);
  else if (schema.shape) {
    for (const [key, child] of Object.entries(schema.shape)) leavesOf(child, [...path, key], into);
  } else if (typeName === "ZodRecord") leavesOf(valueType as Schema, [...path, "*"], into);
  else if (typeName === "ZodArray") leavesOf(type as Schema, [...path, "[]"], into);
  else if (options) for (const option of options) leavesOf(option, path, into);
  else leaf("other");
  return into;
}

const perfSchema = (PartialExecutorConfigSchema as unknown as { shape: { perf: Schema } }).shape.perf;
const LEAVES = leavesOf(perfSchema, []);
const pathsOf = (kind: LeafKind): string[] => [...LEAVES].filter(([, is]) => is === kind).map(([path]) => path);

/** What under `perf` is not a time. A field the schema gains is named here, or is a duration and read below. */
const NOT_DURATIONS = [
  "targets.[]",
  "model.kind",
  "model.vus",
  "model.iterations",
  "model.rate",
  "model.stages.[].target",
  "model.maxVus",
  "groups.*.select",
  "groups.*.model.kind",
  "groups.*.model.vus",
  "groups.*.model.iterations",
  "groups.*.model.rate",
  "groups.*.model.stages.[].target",
  "groups.*.model.maxVus",
  "transport",
  "assertionRecords",
  "workers",
  "limits.vus",
  "limits.rate",
  "periods.*.baseline",
];
/** The bounds object's own values beside its times: `below` and the flag form of `stopOnFail`. */
const inBounds = (path: string): boolean => /\.(?:below|stopOnFail)$/u.test(path);

const TARGETS = ["http://127.0.0.1:4000"];
const closed = (extra: object): PerfConfig =>
  ({ targets: TARGETS, model: { kind: "closed", vus: 1, duration: "1s", ...extra } }) as PerfConfig;
const grouped = (group: object): PerfConfig =>
  ({ targets: TARGETS, groups: { a: { select: "@a", model: { kind: "closed", vus: 1, duration: "1s" }, ...group } } }) as PerfConfig;
const bounded = (bound: unknown): PerfConfig => ({ ...closed({}), thresholds: { run: { p95: bound } } }) as PerfConfig;
const firstModel = (perf: PerfConfig) => resolveLoadModel(perf, {}).model as { durationMs?: number; pacingMs?: number };
const groupOf = (perf: PerfConfig) => resolveLoadGroups(perf).groups[0];
const periodOf = (perf: PerfConfig) => readPerfPeriods(perf.periods)[0];

/** A field, as a config that sets it to `value` and what the load then reads of it, in ms. */
interface Field {
  readonly config: (value: unknown) => PerfConfig;
  readonly read: (perf: PerfConfig) => number | undefined;
}

const boundField: Field = {
  config: (value) => bounded(`< ${String(value)}`),
  read: (perf) => readPerfBound("p95", perf.thresholds?.run?.["p95"] as string).figure,
};
const stopField = (name: "delay" | "hold"): Field => ({
  config: (value) => bounded({ below: "1s", stopOnFail: { [name]: value } }),
  read: (perf) => readPerfBound("p95", perf.thresholds?.run?.["p95"] as never)[`${name}Ms`],
});

const FIELDS: Readonly<Record<string, Field>> = {
  "model.duration": { config: (value) => closed({ duration: value }), read: (perf) => firstModel(perf).durationMs },
  "model.pacing": { config: (value) => closed({ pacing: value }), read: (perf) => firstModel(perf).pacingMs },
  "model.stages.[].duration": {
    config: (value) =>
      ({ targets: TARGETS, model: { kind: "open", maxVus: 1, stages: [{ duration: value, target: 1 }] } }) as PerfConfig,
    read: (perf) => (resolveLoadModel(perf, {}).model as { stages: { durationMs: number }[] }).stages[0]?.durationMs,
  },
  "groups.*.startAt": { config: (value) => grouped({ startAt: value }), read: (perf) => groupOf(perf)?.startAtMs },
  "groups.*.warmUp": { config: (value) => grouped({ warmUp: value }), read: (perf) => groupOf(perf)?.warmUpMs },
  "groups.*.model.duration": {
    config: (value) => grouped({ model: { kind: "closed", vus: 1, duration: value } }),
    read: (perf) => (groupOf(perf)?.model as { durationMs?: number }).durationMs,
  },
  "groups.*.model.pacing": {
    config: (value) => grouped({ model: { kind: "closed", vus: 1, duration: "1s", pacing: value } }),
    read: (perf) => (groupOf(perf)?.model as { pacingMs?: number }).pacingMs,
  },
  "groups.*.model.stages.[].duration": {
    config: (value) => grouped({ model: { kind: "open", maxVus: 1, stages: [{ duration: value, target: 1 }] } }),
    read: (perf) => (groupOf(perf)?.model as { stages: { durationMs: number }[] }).stages[0]?.durationMs,
  },
  warmUp: {
    config: (value) => ({ ...closed({}), warmUp: value }) as PerfConfig,
    read: (perf) => resolveLoadModel(perf, {}).warmUpMs,
  },
  grace: {
    config: (value) => ({ ...closed({}), grace: value }) as PerfConfig,
    read: (perf) => graceMsOf(perf),
  },
  "limits.duration": {
    config: (value) => ({ ...closed({}), limits: { duration: value } }) as PerfConfig,
    read: (perf) => resolveLoadModel(perf, {}).limits.durationMs,
  },
  "periods.*.from": {
    config: (value) => ({ ...closed({}), periods: { a: { from: value, to: "1h" } } }) as PerfConfig,
    read: (perf) => periodOf(perf)?.fromMs,
  },
  "periods.*.to": {
    config: (value) => ({ ...closed({}), periods: { a: { from: 0, to: value } } }) as PerfConfig,
    read: (perf) => periodOf(perf)?.toMs,
  },
};

/** Where a threshold's bounds may sit: each holds the same bound, checked by the one schema and read the one way. */
const BOUND_PATH = /^thresholds\.(?:periods\.\*\.)?(?:run|scenarios\.\*|steps\.\*|operations\.\*)\.\*/u;
const fieldOf = (path: string): Field | undefined => {
  if (!BOUND_PATH.test(path)) return FIELDS[path];
  const [, stop] = /\.stopOnFail\.(delay|hold)$/u.exec(path) ?? [];
  return stop ? stopField(stop as "delay" | "hold") : boundField;
};

const issuesOf = (perf: PerfConfig): string[] => {
  const result = (PartialExecutorConfigSchema as unknown as {
    safeParse(value: unknown): { success: boolean; error?: { issues: { message: string }[] } };
  }).safeParse({ perf });
  return result.error?.issues.map((issue) => issue.message) ?? [];
};

describe("every duration under perf", () => {
  const durations = [...pathsOf("duration"), ...pathsOf("bound")];

  it("knows each value perf can hold: a duration, a bound, or one of the others", () => {
    expect(pathsOf("other").filter((path) => !NOT_DURATIONS.includes(path) && !inBounds(path))).toEqual([]);
    expect(durations.filter((path) => fieldOf(path) === undefined)).toEqual([]);
    // The walk found them: the load's own, the groups', the periods', the bounds' and the stop rule's.
    expect(durations).toEqual(
      expect.arrayContaining([
        ...Object.keys(FIELDS),
        "thresholds.run.*",
        "thresholds.run.*.stopOnFail.delay",
        "thresholds.periods.*.operations.*.*.stopOnFail.hold",
      ])
    );
  });

  it.each(durations)("reads 1m30s as 90,000 ms: %s", (path) => {
    const field = fieldOf(path) as Field;
    const perf = field.config("1m30s");
    expect(issuesOf(perf)).toEqual([]);
    expect(field.read(perf)).toBe(90_000);
  });

  it.each(durations)("refuses what is not a duration with the one error: %s", (path) => {
    const field = fieldOf(path) as Field;
    for (const value of ["1 minute", "30sec", "1m30", "30s1m"]) {
      expect(issuesOf(field.config(value))).toEqual([
        `AM1007: "${value}" is not a duration: use a number of milliseconds or a string such as '500ms', '30s', '1.5h' or '1m30s'`,
      ]);
    }
  });
});
