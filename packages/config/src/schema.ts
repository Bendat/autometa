/**
 * The schemas validate a config; they do not document it. The comment an editor shows for each key is on the key in
 * `input-types.ts`, which is what a package user's editor reads (TypeScript drops comments from an inferred schema type
 * when it writes a declaration file). `schema-types.check.ts` fails the build when the two accept different configs.
 */
import { z } from "zod";

import type { BuildHook, BuilderConfig, BuilderHooks, ModuleFormat, SourceMapSetting } from "./builder-types";
import type { EnvRequirementConfig, ModuleDeclarationInput } from "./input-types";
import { tagExpressionProblem } from "./tag-expression";

export const TimeUnitSchema = z.enum(["ms", "s", "m", "h"]);

// Duration strings such as '500ms', '30s', '2m', '1.5h' (same grammar as the executor's parser).
const DURATION_STRING = /^\s*\d+(?:\.\d+)?\s*(?:ms|s|m|h)\s*$/;

export const TimeoutSchema = z
  .union([
    z.number().nonnegative(),
    z
      .string()
      .regex(
        DURATION_STRING,
        "timeout must be a number of milliseconds or a duration string such as '500ms', '30s', '2m' or '1h'"
      ),
    z.tuple([z.number().nonnegative(), TimeUnitSchema]),
    z.object({
      value: z.number().nonnegative(),
      unit: TimeUnitSchema.optional(),
    }),
  ])
  .optional();

/**
 * Which runtime `autometa run` hands the project to: a host runner, or `"standalone"`, the built-in runtime. The key is
 * optional in the config; with none, the built-in runtime runs, as with `"standalone"` and `--standalone`.
 */
export const RunnerSchema = z.union([
  z.literal("jest"),
  z.literal("vitest"),
  z.literal("playwright"),
  z.literal("standalone"),
]);

/**
 * A tag expression, such as `@smoke`, not `@wip`, or (`@api` or `@ui`) and not `@wip`: checked by the parser the runtime
 * filters with (`@cucumber/tag-expressions`), so an expression the config accepts is one a run can use. One it does not
 * parse is refused with the parser's message.
 */
const TagExpressionSchema = z.string().superRefine((value, context) => {
  const problem = tagExpressionProblem(value);
  if (problem !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: problem });
  }
});

export const TagFilterSchema = TagExpressionSchema.optional();

/** `test.skipTag`: a tag expression, or blank, which turns the rule off. */
export const SkipTagSchema = z
  .string()
  .superRefine((value, context) => {
    const problem = value.trim().length === 0 ? undefined : tagExpressionProblem(value);
    if (problem !== undefined) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: problem });
    }
  })
  .optional();

export const TestSchema = z
  .object({
    timeout: TimeoutSchema,
    tagFilter: TagFilterSchema,
    exclude: TagFilterSchema,
    skipTag: SkipTagSchema,
    console: z.enum(["capture", "inherit"]).optional(),
    retries: z.number().int().nonnegative().optional(),
    repeat: z.number().int().positive().optional(),
    workers: z.union([z.number().int().positive(), z.literal("auto")]).optional(),
    serial: z.array(z.string()).optional(),
  })
  .partial();

export const PathSchema = z.array(z.string());

export const RootSchema = z
  .object({
    features: PathSchema,
    steps: PathSchema,
    support: PathSchema.optional(),
  })
  .catchall(PathSchema);

export const EventsSchema = z.array(z.string());

export const LoggingSchema = z
  .object({
    http: z.boolean().optional(),
    groupSteps: z.boolean().optional(),
  })
  .optional();

/** An environment variable name: what `reporting.redact` takes. Mirrors `ENV_NAME_PATTERN` in `@autometa/env`. */
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const MaskNameList = (kind: "headers" | "query" | "fields") =>
  z
    .array(
      z
        .string()
        .trim()
        .min(1, `AM4115: reporting.mask.${kind} takes names, not empty strings.`)
        .refine((entry) => kind !== "fields" || entry.split(".").every((segment) => segment.trim() !== ""), {
          message:
            'AM4115: reporting.mask.fields takes JSON paths made of keys joined by ".", such as "data.card.number", with "*" for one level and "**" for any depth ("**.password"). A path cannot have an empty segment.',
        })
    )
    .optional();

/**
 * `reporting.mask`: header names, query parameters and JSON field paths that every HTTP client masks wherever an exchange is
 * recorded. `reveal` and `where` belong to a client or a request, never to the config, which is the widest scope: they are
 * refused with `AM4115`.
 */
export const ReportingMaskSchema = z
  .object({
    headers: MaskNameList("headers"),
    query: MaskNameList("query"),
    fields: MaskNameList("fields"),
  })
  .passthrough()
  .superRefine((value, ctx) => {
    for (const key of ["reveal", "where"] as const) {
      if (key in value) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message:
            key === "reveal"
              ? "AM4115: reporting.mask takes no reveal: the config masks for every client, and a client or a request is the narrower scope that shows a name again. Put reveal in the HTTP client's mask (httpClient({ mask: { reveal: { ... } } })) or in one request's mask."
              : "AM4115: reporting.mask takes no where: the config masks for every client and every operation. Put a rule with where in the HTTP client's mask (httpClient({ mask: [{ where: \"POST /v1/sessions\", fields: [...] }] })).",
        });
      }
    }
  })
  .transform(({ headers, query, fields }) => ({
    ...(headers !== undefined ? { headers } : {}),
    ...(query !== undefined ? { query } : {}),
    ...(fields !== undefined ? { fields } : {}),
  }));

/**
 * The accent colours of Autometa Report (`@autometa/report`), in the order the report documents them. `indigo` is the
 * default. The accent marks links, focus and selection, never a status. `@autometa/report` takes this list as its own.
 */
export const REPORT_ACCENTS = ["indigo", "blue", "cyan", "ink", "plum", "magenta", "orange"] as const;

/** One of the report's accent colours: what `reporting.report.accent` and `buildReport({ accent })` take. */
export type ReportAccent = (typeof REPORT_ACCENTS)[number];

export const ReportAccentSchema = z.enum(REPORT_ACCENTS);

/**
 * `reporting.ciGroups`: whether the standalone runtime folds each passed scenario's output into a CI log group, and in
 * which provider's syntax. `auto` reads the environment.
 */
export const CiGroupsSchema = z.enum(["auto", "off", "github", "gitlab", "azure"]);

export const ReporterSchema = z
  .object({
    ciGroups: CiGroupsSchema.optional(),
    terminal: z
      .object({
        logs: z.enum(["auto", "all", "failed"]).optional(),
      })
      .optional(),
    redact: z
      .array(
        z.string().regex(ENV_NAME, {
          message:
            "reporting.redact takes environment variable names (letters, digits and underscores, such as CAFE_RELAY_ADDRESS), not values. Set the variable in the environment and list its name here.",
        })
      )
      .optional(),
    mask: ReportingMaskSchema.optional(),
    report: z
      .object({
        accent: ReportAccentSchema.optional(),
        panels: z.array(z.string().min(1, "reporting.report.panels takes file paths, not empty strings")).optional(),
      })
      .optional(),
  })
  .optional();

/** An `http` or `https` URL holding `{traceId}`: what `tracing.link` takes. */
const isTraceLink = (value: string): boolean => /^https?:\/\/[^\s]+$/i.test(value) && value.includes("{traceId}");

const TracingExportSchema = z.object({
  endpoint: z
    .string()
    .refine((value) => /^https?:\/\/[^\s]+$/i.test(value), {
      message: 'tracing.export.endpoint takes an http or https URL, such as "http://localhost:4318/v1/traces".',
    })
    .optional(),
  headers: z.record(z.string().min(1), z.string()).optional(),
});

const TracingSourceSchema = z.union([
  z
    .object({
      otlp: z
        .object({
          url: z.string().refine(isTraceLink, {
            message:
              'tracing.source.otlp.url takes an http or https URL holding {traceId}, such as "http://localhost:16686/api/v3/traces/{traceId}".',
          }),
          headers: z.record(z.string().min(1), z.string()).optional(),
        })
        .strict(),
    })
    .strict(),
  z.object({ use: z.string().min(1, "tracing.source.use takes a package or a file of the project"), options: z.unknown() }).strict(),
]);

export const TracingSchema = z
  .object({
    propagate: z.boolean().optional(),
    sample: z
      .number()
      .min(0, "tracing.sample takes a share between 0 and 1, such as 0.1 for one attempt in ten.")
      .max(1, "tracing.sample takes a share between 0 and 1, such as 0.1 for one attempt in ten.")
      .optional(),
    baggage: z.boolean().optional(),
    export: z.union([z.boolean(), TracingExportSchema]).optional(),
    link: z
      .string()
      .refine(isTraceLink, {
        message: 'tracing.link takes an http or https URL holding {traceId}, such as "https://traces.example/trace/{traceId}".',
      })
      .optional(),
    source: TracingSourceSchema.optional(),
    attributes: z.array(z.string().min(1, "tracing.attributes takes attribute names, not empty strings")).optional(),
    logs: z.boolean().optional(),
  })
  .optional();

/** A display title: what the report and the CLI show for a group or module (D-183). Never empty. */
const TitleSchema = z.string().min(1, "a title must not be empty");

export const ModuleFormatSchema: z.ZodType<ModuleFormat> = z.enum(["cjs", "esm"]);

export const PartialRootSchema = RootSchema.partial();

/**
 * A module as `modules.groups` writes it: its name (a folder under the group's root), or an object with the name, an
 * optional `title` for display and the `submodules` under it. A bare name cannot carry a title; use `modules.titles`.
 */
const ModuleDeclarationSchema: z.ZodType<ModuleDeclarationInput> = z.lazy(() =>
  z.union([
    z.string(),
    z.object({
      name: z.string().min(1),
      title: TitleSchema.optional(),
      submodules: z.array(ModuleDeclarationSchema).optional(),
    }),
  ])
);

export const ModulesConfigSchema = z.object({
  stepScoping: z.enum(["global", "scoped"]).optional(),
  hoistedFeatures: z
    .object({
      scope: z.enum(["tag", "directory"]).optional(),
      strict: z.boolean().optional(),
    })
    .optional(),
  relativeRoots: PartialRootSchema.optional(),
  discover: z.string().min(1).optional(),
  groups: z
    .record(
      z.object({
        root: z.string(),
        /** What the report and the CLI show for the group. Defaults to the group's name; never empty. */
        title: TitleSchema.optional(),
        modules: z.array(ModuleDeclarationSchema).default([]),
      })
    )
    .optional(),
  titles: z.record(z.string().min(1), TitleSchema).optional(),
  explicit: z.array(z.string()).optional(),
});

const SourceMapSchema: z.ZodType<SourceMapSetting> = z.union([
  z.literal(true),
  z.literal(false),
  z.literal("inline"),
  z.literal("external"),
]);

const BuildHookSchema: z.ZodType<BuildHook> = z.custom<BuildHook>((value) => {
  return typeof value === "function";
}, {
  message: "build hooks must be functions",
});

const BuilderHooksSchema: z.ZodType<BuilderHooks> = z.object({
  before: z.array(BuildHookSchema).optional(),
  after: z.array(BuildHookSchema).optional(),
});

export const BuilderConfigSchema: z.ZodType<BuilderConfig> = z
  .object({
    format: ModuleFormatSchema.optional(),
    target: z.union([z.string(), z.array(z.string()).nonempty()]).optional(),
    sourcemap: SourceMapSchema.optional(),
    tsconfig: z.string().optional(),
    external: z.array(z.string()).optional(),
    outDir: z.string().optional(),
    hooks: BuilderHooksSchema.optional(),
  });

/** A spec's name becomes a folder and an identifier in the generated code, so it stays plain. */
const SPEC_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SpecNameSchema = z
  .string()
  .regex(SPEC_NAME, "an OpenAPI spec name may use letters, digits, '.', '_' and '-', and starts with a letter or digit");

export const OpenApiSpecSchema = z.object({
  source: z.string().min(1),
  validate: z.enum(["error", "warn"]).optional(),
});

export const PartialOpenApiSpecSchema = OpenApiSpecSchema.partial();

/**
 * The folder a spec name becomes, as Windows and macOS see it: names compare without regard to
 * case, and Windows drops trailing dots. Names with the same key share an output folder.
 */
export const specFolderKey = (name: string): string => {
  let end = name.length;
  while (end > 0 && name[end - 1] === ".") end -= 1;
  return name.slice(0, end).toLowerCase();
};

/** AM4417: two spec names in one `specs` map that share an output folder on a case-insensitive filesystem. */
const rejectSharedFolders = (specs: Record<string, unknown> | undefined, ctx: z.RefinementCtx): void => {
  const seen = new Map<string, string>();
  for (const name of Object.keys(specs ?? {})) {
    const key = specFolderKey(name);
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, name);
      continue;
    }
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["specs", name],
      message: `AM4417: The OpenAPI specs "${first}" and "${name}" would generate into the same folder on a case-insensitive filesystem. Give them names that differ by more than case.`,
    });
  }
};

export const OpenApiSchema = z
  .object({
    specs: z.record(SpecNameSchema, OpenApiSpecSchema).optional(),
  })
  .superRefine((value, ctx) => rejectSharedFolders(value.specs, ctx));

export const PartialOpenApiSchema = z
  .object({
    specs: z.record(SpecNameSchema, PartialOpenApiSpecSchema).optional(),
  })
  .superRefine((value, ctx) => rejectSharedFolders(value.specs, ctx));

export type { EnvRequirementConfig };
const EnvRequirementSchema: z.ZodType<EnvRequirementConfig> = z.lazy(() =>
  z.union([
    z.string().min(1),
    z.object({ allOf: z.array(EnvRequirementSchema).min(1) }).strict(),
    z.object({ anyOf: z.array(EnvRequirementSchema).min(1) }).strict(),
  ])
);

/**
 * The `env` block: named requirement sets that a node's `requires: "name"` refers to, and what a scenario does when
 * its node's requirement is not met (`skip` shows it as skipped with the reason; `fail` fails it, for CI profiles).
 */
export const EnvConfigSchema = z.object({
  requirements: z.record(z.string().min(1), EnvRequirementSchema).optional(),
  onMissing: z.enum(["skip", "fail"]).optional(),
});

export const ExecutorConfigSchema = z.object({
  runner: RunnerSchema.optional(),
  test: TestSchema.optional(),
  roots: RootSchema.optional(),
  modules: ModulesConfigSchema.optional(),
  events: EventsSchema.optional(),
  builder: BuilderConfigSchema.optional(),
  logging: LoggingSchema.optional(),
  reporting: ReporterSchema.optional(),
  tracing: TracingSchema.optional(),
  openapi: OpenApiSchema.optional(),
  env: EnvConfigSchema.optional(),
}).superRefine((value, ctx) => {
  if (value.roots) {
    return;
  }

  const modules = value.modules;
  if (!modules) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["roots"],
      message: '"roots" is required unless "modules.relativeRoots" defines at least "features" and "steps".',
    });
    return;
  }

  const declaredModules =
    (modules.explicit?.some((entry) => entry.trim().length > 0) ?? false) ||
    modules.discover !== undefined ||
    (modules.groups ? Object.values(modules.groups).some((group) => group.modules.length > 0) : false);

  if (!declaredModules) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["modules"],
      message:
        'When omitting "roots", at least one module must be declared via "modules.groups", "modules.discover" or "modules.explicit".',
    });
  }

  const relativeRoots = modules.relativeRoots;
  const hasFeatures =
    !!relativeRoots && Array.isArray(relativeRoots.features) && relativeRoots.features.length > 0;
  const hasSteps =
    !!relativeRoots && Array.isArray(relativeRoots.steps) && relativeRoots.steps.length > 0;

  if (!hasFeatures || !hasSteps) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["modules", "relativeRoots"],
      message:
        'When omitting "roots", "modules.relativeRoots" must include non-empty "features" and "steps" entries.',
    });
  }
}).transform((value) => {
  return {
    ...value,
    roots: value.roots ?? {
      features: [],
      steps: [],
    },
  };
});

export const PartialExecutorConfigSchema = z.object({
  runner: RunnerSchema.optional(),
  test: TestSchema.optional(),
  roots: PartialRootSchema.optional(),
  modules: ModulesConfigSchema.optional(),
  events: EventsSchema.optional(),
  builder: BuilderConfigSchema.optional(),
  logging: LoggingSchema.optional(),
  reporting: ReporterSchema.optional(),
  tracing: TracingSchema.optional(),
  openapi: PartialOpenApiSchema.optional(),
  env: EnvConfigSchema.optional(),
});
