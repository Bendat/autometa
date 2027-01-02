import { HookKind } from "@autometa/events";

import {
  ACTIVITY_MEDIA_TYPE,
  ASSERTION_MEDIA_TYPE,
  FEATURE_FAILURE_MEDIA_TYPE,
  LOAD_SUMMARY_MEDIA_TYPE,
  RUN_MEDIA_TYPE,
  SCENARIO_OUTCOME_MEDIA_TYPE,
} from "./media-types.js";

/**
 * JSON Schemas (draft 2020-12) for the records Autometa writes into the Messages stream. They are
 * the contract for readers written in other languages. Unknown properties are allowed on purpose:
 * a reader must ignore fields it does not know.
 */
export interface RecordSchema {
  readonly $schema: "https://json-schema.org/draft/2020-12/schema";
  readonly $id: string;
  readonly title: string;
  readonly type: "object";
  readonly required: readonly string[];
  readonly properties: Readonly<Record<string, unknown>>;
}

const DRAFT = "https://json-schema.org/draft/2020-12/schema" as const;

const errorSchema = {
  type: "object",
  required: ["message"],
  properties: { type: { type: "string" }, message: { type: "string" } },
} as const;

export const ACTIVITY_SCHEMA: RecordSchema = {
  $schema: DRAFT,
  $id: ACTIVITY_MEDIA_TYPE,
  title: "Autometa activity record, version 1",
  type: "object",
  required: ["version", "id", "kind", "name", "startedAt", "durationMs", "status"],
  properties: {
    version: { const: 1 },
    id: { type: "string" },
    kind: { enum: ["http", "db", "queue", "browser", "custom"] },
    name: { type: "string" },
    startedAt: { type: "number" },
    durationMs: { type: "number" },
    status: { enum: ["passed", "failed"] },
    parentId: { type: "string" },
    attempts: { type: "integer" },
    summary: { type: "object" },
    error: errorSchema,
  },
};

export const ASSERTION_SCHEMA: RecordSchema = {
  $schema: DRAFT,
  $id: ASSERTION_MEDIA_TYPE,
  title: "Autometa assertion record, version 1",
  type: "object",
  required: ["version", "matcher", "mode", "passed"],
  properties: {
    version: { const: 1 },
    matcher: { type: "string" },
    label: { type: "string" },
    mode: { enum: ["hard", "soft", "polled"] },
    passed: { type: "boolean" },
    source: { type: "string" },
    expected: { type: "string" },
    activityId: { type: "string" },
    attempts: { type: "integer" },
    delegate: { enum: ["playwright"] },
    compared: {
      type: "object",
      properties: {
        actual: { type: "string" },
        truncated: { type: "boolean" },
        columns: { type: "array", items: { type: "string" } },
        rows: { type: "integer" },
        cells: { type: "array", items: { type: "array", items: { type: "string" } } },
      },
    },
    lastFailure: { type: "string" },
    folded: {
      type: "object",
      required: ["checked", "failed"],
      properties: {
        checked: { type: "integer" },
        failed: { type: "integer" },
        total: { type: "integer" },
        failures: {
          type: "array",
          items: {
            type: "object",
            required: ["index", "matcher", "message"],
            properties: {
              index: { type: "integer" },
              matcher: { type: "string" },
              label: { type: "string" },
              message: { type: "string" },
            },
          },
        },
      },
    },
    withheld: { type: "boolean" },
    masked: { type: "boolean" },
    omitted: {
      type: "object",
      required: ["passed"],
      properties: { passed: { type: "integer" }, failed: { type: "integer" } },
    },
    failure: {
      type: "object",
      required: ["message"],
      properties: { message: { type: "string" }, expected: {}, actual: {}, lossy: { type: "boolean" } },
    },
  },
};

export const SCENARIO_OUTCOME_SCHEMA: RecordSchema = {
  $schema: DRAFT,
  $id: SCENARIO_OUTCOME_MEDIA_TYPE,
  title: "Autometa scenario outcome record, version 1",
  type: "object",
  required: ["version", "status"],
  properties: {
    version: { const: 1 },
    status: { enum: ["passed", "failed", "skipped", "pending", "inconclusive", "judge-error", "budget-exceeded"] },
    reason: { type: "string" },
    attempts: { type: "integer" },
    flaky: { const: true },
    repeat: {
      type: "object",
      required: ["index", "of"],
      properties: {
        index: { type: "integer" },
        of: { type: "integer" },
        passed: { type: "integer" },
        failed: { type: "integer" },
        other: { type: "integer" },
      },
    },
    quarantine: {
      type: "object",
      required: ["state", "reason", "owner", "since"],
      properties: {
        state: { enum: ["held", "passed"] },
        reason: { type: "string" },
        owner: { type: "string" },
        since: { type: "string" },
        expires: { type: "string" },
        issue: { type: "string" },
      },
    },
  },
};

export const FEATURE_FAILURE_SCHEMA: RecordSchema = {
  $schema: DRAFT,
  $id: FEATURE_FAILURE_MEDIA_TYPE,
  title: "Autometa feature failure record, version 1",
  type: "object",
  required: ["version", "uri", "message"],
  properties: {
    version: { const: 1 },
    uri: { type: "string" },
    code: { type: "string" },
    node: { type: "string" },
    message: { type: "string" },
  },
};

export const RUN_SCHEMA: RecordSchema = {
  $schema: DRAFT,
  $id: RUN_MEDIA_TYPE,
  title: "Autometa run record, version 1",
  type: "object",
  required: ["version", "environment"],
  properties: {
    version: { const: 1 },
    environment: { type: "string" },
    cli: { type: "string" },
  },
};

const histogramSchema = {
  type: "object",
  required: ["count", "sum", "counts"],
  properties: {
    count: { type: "integer", minimum: 0 },
    sum: { type: "number" },
    min: { type: "number" },
    max: { type: "number" },
    offset: { type: "integer" },
    counts: { type: "array", items: { type: "integer", minimum: 0 } },
  },
} as const;

const countsSchema = { type: "object", additionalProperties: { type: "integer", minimum: 0 } } as const;

const thresholdTargetSchema = { enum: ["run", "scenario", "step", "operation"] } as const;

/** The load model of a group. */
const loadModelSchema = {
  oneOf: [
    {
      type: "object",
      required: ["kind", "vus"],
      properties: {
        kind: { const: "closed" },
        vus: { type: "integer", minimum: 1 },
        iterations: { type: "integer", minimum: 1 },
        durationMs: { type: "number", minimum: 0 },
        pacingMs: { type: "number", minimum: 0 },
      },
    },
    {
      type: "object",
      required: ["kind", "maxVus", "stages"],
      properties: {
        kind: { const: "open" },
        maxVus: { type: "integer", minimum: 1 },
        maxQueued: { type: "integer", minimum: 0 },
        stages: {
          type: "array",
          items: {
            type: "object",
            required: ["durationMs", "from", "to"],
            properties: { durationMs: { type: "number" }, from: { type: "number" }, to: { type: "number" } },
          },
        },
      },
    },
  ],
} as const;

/** What a period kept of one scenario, step definition or operation, each named by `key`. */
const periodEntriesSchema = <Key extends string>(key: Key) => ({
  type: "array",
  items: {
    type: "object",
    required: [key, "latency", "errors"],
    properties: { [key]: { type: "string" }, latency: histogramSchema, errors: { type: "integer", minimum: 0 } },
  },
});

const countSchema = { type: "integer", minimum: 0 };

const p95ListSchema = { type: "array", items: { anyOf: [{ type: "number", minimum: 0 }, { type: "null" }] } };

const seriesSchema = {
  type: "object",
  required: ["windowMs", "groupFields", "thresholdScenarios", "points"],
  properties: {
    windowMs: { type: "number", exclusiveMinimum: 0 },
    groupFields: {
      type: "array",
      items: { enum: ["arrivals", "completed", "errors", "dropped", "activeUsers"] },
      minItems: 5,
      maxItems: 5,
      uniqueItems: true,
    },
    thresholdScenarios: { type: "array", items: { anyOf: [countSchema, { type: "null" }] } },
    points: {
      type: "array",
      maxItems: 600,
      items: {
        type: "object",
        required: ["t", "groups", "p95"],
        properties: {
          t: { type: "number", minimum: 0 },
          groups: { type: "array", items: { type: "array", items: countSchema, minItems: 5, maxItems: 5 } },
          p95: {
            type: "object",
            required: ["thresholds"],
            properties: { thresholds: p95ListSchema, scenarios: p95ListSchema },
          },
        },
      },
    },
  },
};

export const LOAD_SUMMARY_SCHEMA: RecordSchema = {
  $schema: DRAFT,
  $id: LOAD_SUMMARY_MEDIA_TYPE,
  title: "Autometa load summary record, version 1",
  type: "object",
  required: [
    "version",
    "environment",
    "targets",
    "seed",
    "workers",
    "groups",
    "wallMs",
    "iterations",
    "stopped",
    "abandoned",
    "graceMs",
    "endedWorkers",
    "histogram",
    "scenarios",
    "steps",
    "operations",
    "errors",
    "unattributed",
    "thresholds",
  ],
  properties: {
    version: { const: 1 },
    environment: { type: "string" },
    targets: { type: "array", items: { type: "string" } },
    seed: { type: "number" },
    workers: { type: "integer", minimum: 1 },
    wallMs: { type: "number", minimum: 0 },
    iterations: { type: "integer", minimum: 0 },
    stopped: { type: "boolean" },
    abandoned: { type: "integer", minimum: 0 },
    graceMs: { type: "integer", minimum: 0 },
    endedWorkers: {
      type: "array",
      items: {
        type: "object",
        required: ["worker", "during"],
        additionalProperties: false,
        properties: { worker: { type: "integer", minimum: 1 }, during: { enum: ["load", "teardown"] } },
      },
      uniqueItems: true,
    },
    arrivals: {
      type: "object",
      required: ["arrived", "dropped"],
      properties: { arrived: { type: "integer", minimum: 0 }, dropped: { type: "integer", minimum: 0 } },
    },
    histogram: {
      type: "object",
      required: ["floorMs", "growth", "bucketsPerBar"],
      properties: {
        floorMs: { type: "number", exclusiveMinimum: 0 },
        growth: { type: "number", exclusiveMinimum: 1 },
        bucketsPerBar: { type: "integer", minimum: 1 },
      },
    },
    scenarios: {
      type: "array",
      items: {
        type: "object",
        required: ["scenario", "group", "latency", "service", "errors", "late"],
        properties: {
          scenario: { type: "string" },
          uri: { type: "string" },
          group: { type: "string" },
          share: { type: "number", minimum: 0, maximum: 1 },
          latency: histogramSchema,
          service: histogramSchema,
          errors: { type: "integer", minimum: 0 },
          late: { type: "integer", minimum: 0 },
        },
      },
    },
    groups: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["name", "model", "startAtMs", "warmUpMs", "startMs", "endMs", "scenarios", "iterations"],
        properties: {
          name: { type: "string" },
          model: loadModelSchema,
          startAtMs: { type: "number", minimum: 0 },
          warmUpMs: { type: "number", minimum: 0 },
          startMs: { type: "number", minimum: 0 },
          endMs: { type: "number", minimum: 0 },
          scenarios: { type: "array", items: { type: "string" } },
          iterations: { type: "integer", minimum: 0 },
        },
      },
    },
    series: seriesSchema,
    periods: {
      type: "array",
      items: {
        type: "object",
        required: ["name", "fromMs", "toMs", "scenarios", "steps", "operations"],
        properties: {
          name: { type: "string" },
          fromMs: { type: "number", minimum: 0 },
          toMs: { type: "number", minimum: 0 },
          baseline: { const: true },
          scenarios: periodEntriesSchema("id"),
          steps: periodEntriesSchema("definition"),
          operations: periodEntriesSchema("key"),
        },
      },
    },
    steps: {
      type: "array",
      items: {
        type: "object",
        required: ["scenario", "index", "keyword", "text", "setUp", "latency", "totalMs", "meanMs", "operations", "errors"],
        properties: {
          scenario: { type: "string" },
          uri: { type: "string" },
          index: { type: "integer", minimum: 0 },
          keyword: { type: "string" },
          text: { type: "string" },
          definition: { type: "string" },
          setUp: { type: "boolean" },
          latency: histogramSchema,
          totalMs: { type: "number", minimum: 0 },
          meanMs: { type: "number", minimum: 0 },
          operations: {
            type: "array",
            items: {
              type: "object",
              required: ["key", "count", "totalMs"],
              properties: { key: { type: "string" }, count: { type: "integer", minimum: 0 }, totalMs: { type: "number", minimum: 0 } },
            },
          },
          otherOperations: {
            type: "object",
            required: ["operations", "count", "totalMs"],
            properties: {
              operations: { type: "integer", minimum: 1 },
              count: { type: "integer", minimum: 0 },
              totalMs: { type: "number", minimum: 0 },
            },
          },
          parts: {
            type: "object",
            required: ["offset", "bars"],
            properties: {
              offset: { type: "integer" },
              bars: { type: "array", items: { type: "array", items: { type: "number", minimum: 0 } } },
            },
          },
          bands: {
            type: "array",
            items: {
              type: "object",
              required: ["band", "iterations", "meanMs", "operations", "otherMs", "outsideMs"],
              properties: {
                band: { type: "string" },
                bound: { type: "string" },
                iterations: { type: "integer", minimum: 1 },
                meanMs: { type: "number", minimum: 0 },
                operations: { type: "array", items: { type: "number", minimum: 0 } },
                otherMs: { type: "number", minimum: 0 },
                outsideMs: { type: "number", minimum: 0 },
              },
            },
          },
          errors: { type: "integer", minimum: 0 },
        },
      },
    },
    operations: {
      type: "array",
      items: {
        type: "object",
        required: ["key", "latency", "outcomes"],
        properties: { key: { type: "string" }, latency: histogramSchema, outcomes: countsSchema },
      },
    },
    errors: countsSchema,
    unattributed: { type: "integer", minimum: 0 },
    thresholds: {
      type: "array",
      items: {
        type: "object",
        required: ["target", "metric", "bound", "comparison", "figure", "passed"],
        properties: {
          target: thresholdTargetSchema,
          name: { type: "string" },
          uri: { type: "string" },
          metric: { type: "string" },
          bound: { type: "string" },
          comparison: { enum: ["<", "<=", ">", ">=", "="] },
          figure: { type: "number" },
          measured: { type: "number" },
          passed: { type: "boolean" },
          stopOnFail: { const: true },
          period: { type: "string" },
        },
      },
    },
    generator: {
      type: "object",
      required: ["windows", "loopDelayP99Ms", "overloadedWindows", "overloaded", "cpuMs"],
      properties: {
        windows: { type: "integer", minimum: 0 },
        loopDelayP99Ms: { type: "number", minimum: 0 },
        overloadedWindows: { type: "integer", minimum: 0 },
        overloaded: { type: "boolean" },
        cpuMs: { type: "number", minimum: 0 },
        mainProcess: {
          type: "object",
          required: ["loopDelayP99Ms", "overloadedWindows", "overloaded"],
          properties: {
            loopDelayP99Ms: { type: "number", minimum: 0 },
            overloadedWindows: { type: "integer", minimum: 0 },
            overloaded: { type: "boolean" },
          },
        },
      },
    },
    assertionRecords: { const: "all" },
    stoppedBy: {
      oneOf: [
        {
          type: "object",
          required: ["target", "metric", "bound", "comparison", "figure", "failingMs"],
          properties: {
            target: thresholdTargetSchema,
            name: { type: "string" },
            uri: { type: "string" },
            metric: { type: "string" },
            bound: { type: "string" },
            comparison: { enum: ["<", "<=", ">", ">=", "="] },
            figure: { type: "number" },
            period: { type: "string" },
            failingMs: { type: "number", minimum: 0 },
          },
        },
        {
          type: "object",
          required: ["worker", "error"],
          properties: { worker: { type: "integer", minimum: 1 }, error: { type: "string" } },
        },
        {
          type: "object",
          required: ["limit", "durationMs"],
          properties: { limit: { const: "duration" }, durationMs: { type: "number", minimum: 0 } },
        },
      ],
    },
    teardownFailures: {
      type: "array",
      minItems: 1,
      items: {
        oneOf: [
          {
            type: "object",
            required: ["kind", "name", "scope", "error", "count"],
            properties: {
              kind: { const: "fixture" },
              name: { type: "string" },
              scope: { enum: ["run", "worker", "vu", "feature"] },
              error: { type: "string" },
              count: { type: "integer", minimum: 0 },
              smokePass: { const: true },
            },
            // Nothing is counted only when the smoke pass alone failed.
            anyOf: [
              { type: "object", properties: { count: { type: "integer", minimum: 1 } } },
              { type: "object", required: ["smokePass"], properties: { smokePass: { const: true } } },
            ],
          },
          {
            type: "object",
            required: ["kind", "name", "hook", "error", "count"],
            properties: {
              kind: { const: "hook" },
              name: { type: "string" },
              hook: { enum: Object.values(HookKind) },
              error: { type: "string" },
              count: { type: "integer", minimum: 0 },
              smokePass: { const: true },
            },
            anyOf: [
              { type: "object", properties: { count: { type: "integer", minimum: 1 } } },
              { type: "object", required: ["smokePass"], properties: { smokePass: { const: true } } },
            ],
          },
          {
            type: "object",
            required: ["kind", "worker", "error", "count"],
            properties: {
              kind: { const: "worker" },
              worker: { type: "integer", minimum: 1 },
              error: { type: "string" },
              count: { type: "integer", minimum: 1 },
            },
          },
          {
            type: "object",
            required: ["kind", "graceMs", "error", "count"],
            properties: {
              kind: { const: "timeout" },
              graceMs: { type: "integer", minimum: 0 },
              during: {
                type: "object",
                required: ["kind", "name"],
                properties: { kind: { enum: ["fixture", "hook"] }, name: { type: "string" } },
              },
              error: { type: "string" },
              count: { type: "integer", minimum: 1 },
            },
          },
        ],
      },
    },
    exemplars: {
      type: "array",
      items: {
        type: "object",
        required: ["scenario", "kind", "group", "worker", "vu", "intendedMs", "startMs", "latencyMs", "serviceMs", "outcome", "view"],
        properties: {
          scenario: { type: "string" },
          uri: { type: "string" },
          kind: { enum: ["slowest", "failed", "typical"] },
          errorGroup: { type: "string" },
          group: { type: "string" },
          worker: { type: "integer", minimum: 1 },
          vu: { type: "integer", minimum: 0 },
          intendedMs: { type: "number" },
          startMs: { type: "number" },
          latencyMs: { type: "number" },
          serviceMs: { type: "number", minimum: 0 },
          outcome: { type: "string" },
          // The scenario view (`ScenarioView` of `@autometa/messages/view`): its own `version` says how to read it.
          view: {
            type: "object",
            required: ["version", "feature", "keyword", "name", "tags", "attempts"],
            properties: {
              version: { const: 1 },
              feature: { type: "object" },
              keyword: { type: "string" },
              name: { type: "string" },
              tags: { type: "array", items: { type: "string" } },
              attempts: { type: "array" },
            },
          },
        },
      },
    },
  },
};

/**
 * The schemas of the records this package owns, keyed by the media type each describes. A record
 * owned by another package (the HTTP exchange) is defined and tested there.
 */
export const RECORD_SCHEMAS: Readonly<Record<string, RecordSchema>> = {
  [ACTIVITY_MEDIA_TYPE]: ACTIVITY_SCHEMA,
  [ASSERTION_MEDIA_TYPE]: ASSERTION_SCHEMA,
  [SCENARIO_OUTCOME_MEDIA_TYPE]: SCENARIO_OUTCOME_SCHEMA,
  [FEATURE_FAILURE_MEDIA_TYPE]: FEATURE_FAILURE_SCHEMA,
  [RUN_MEDIA_TYPE]: RUN_SCHEMA,
  [LOAD_SUMMARY_MEDIA_TYPE]: LOAD_SUMMARY_SCHEMA,
};
