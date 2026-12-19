import { z } from "zod";

import type { BuildHook, BuilderConfig, BuilderHooks, ModuleFormat, SourceMapSetting } from "./builder-types";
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
 * A tag expression, such as `@smoke`, `not @wip` or `(@api or @ui) and not @wip`: checked by the parser the runtime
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

export const TestSchema = z
  .object({
    timeout: TimeoutSchema,
    /**
     * Which scenarios run: a tag expression a scenario's tags must satisfy. Unset by default, so every scenario runs.
     * `--tags`, `AUTOMETA_TAGS` and `CUCUMBER_FILTER_TAGS` replace it for one run, and an `environments` entry may set its
     * own. Checked by the tag-expression parser at load time. To keep scenarios out of a run whatever selects the rest,
     * use `exclude`, which a selection cannot replace.
     *
     * @example
     * test: { tagFilter: "(@api or @ui) and not @slow" }
     *
     * @see https://bendat.github.io/autometa/docs/how-to/running/tag-filters
     */
    tagFilter: TagFilterSchema,
    /**
     * Scenarios a run never starts: a tag expression, ANDed as `not (<exclude>)` with whichever selection wins
     * (`--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` or `tagFilter`), so `--tags @smoke` skips a scenario that is
     * `@smoke @wip` when this is `"@wip"`. Unset by default, which excludes nothing. An `environments` entry may set its
     * own. `autometa run --no-exclude` (or `AUTOMETA_NO_EXCLUDE=1`) drops it for one run. The run header and
     * `autometa list` name it. Checked by the tag-expression parser at load time.
     *
     * @example
     * test: { exclude: "@wip or @quarantine" }
     *
     * @see https://bendat.github.io/autometa/docs/how-to/running/tag-filters
     */
    exclude: TagFilterSchema,
    groupLogging: z.boolean().optional(),
    /**
     * What the standalone runtime does with a step's `console.log`, `info`, `debug`, `warn` and `error` (D-134): `capture`
     * (the default) turns each call into a log entry of the step or hook that made it, shown under that step when its
     * scenario ends; `inherit` leaves the console alone, so a call writes at once. `AUTOMETA_CONSOLE=inherit` does the
     * same for one run. Vitest, Jest and Playwright capture the console themselves and ignore it.
     */
    console: z.enum(["capture", "inherit"]).optional(),
    /**
     * How many more times to run a scenario that fails: a whole number, 0 (no retries) by default. Needs `timeout`.
     */
    retries: z.number().int().nonnegative().optional(),
    /**
     * How many times to run each scenario in one run: a whole number, 1 (once) by default. Every repetition must pass.
     * Needs `timeout` when above 1. `AUTOMETA_REPEAT` and `autometa run --repeat <n>` override it.
     */
    repeat: z.number().int().positive().optional(),
    /**
     * How many worker processes run feature files on the standalone runtime: a whole number of 1 or more, or `"auto"` (half
     * the processors, at least 1). 1 (the default) runs in the command's own process. `AUTOMETA_WORKERS` and
     * `autometa run --workers <n|auto>` override it. Vitest, Jest and Playwright ignore it.
     */
    workers: z.union([z.number().int().positive(), z.literal("auto")]).optional(),
    /**
     * Feature files that never run beside another feature file when `workers` is above 1 (D-146): paths or globs relative to the
     * project root, files or folders. They run last, one after another in file order, on one worker, when every other file has
     * finished. A feature file with a `@serial` tag on any scenario is serial too. With one worker the list does nothing.
     * `"."` (or `"./"`) is the whole project. An entry that names no path (empty, blank, `"/"`) is refused with AM1029 when
     * the config resolves.
     */
    serial: z.array(z.string()).optional(),
  })
  .partial();

export const ShimSchema = z.object({
  errorCause: z.boolean().optional(),
});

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

export const ReporterSchema = z
  .object({
    /**
     * What the terminal prints as a run goes (the standalone runtime's report). `logs` is which entries a step wrote
     * with `log(...)` a scenario that passed shows: `auto` (the default) shows the console's and the `warn` and `error`
     * ones, `all` every entry, `failed` only those of a scenario that did not pass.
     */
    terminal: z
      .object({
        logs: z.enum(["auto", "all", "failed"]).optional(),
      })
      .optional(),
    /**
     * Names of environment variables whose values are masked from the start of every run (D-96 item 3). The names
     * are committed with the config, so a literal value is refused: the message never repeats the entry.
     */
    redact: z
      .array(
        z.string().regex(ENV_NAME, {
          message:
            "reporting.redact takes environment variable names (letters, digits and underscores, such as CAFE_RELAY_ADDRESS), not values. Set the variable in the environment and list its name here.",
        })
      )
      .optional(),
    /**
     * Header names, query parameters and JSON field paths that every HTTP client masks wherever it records an exchange (a
     * failure, the `capture` attachment, the ledger, the report), by what they are called rather than by their value.
     *
     * - `headers`: header names, in any case (`"x-session-id"`).
     * - `query`: query parameter names (`"api_token"`). The signed-URL parameters (`X-Goog-Signature`, `X-Amz-Signature`,
     *   `sig` and the other cloud ones) are always masked, with or without this key.
     * - `fields`: JSON paths in request and response bodies: `"data.card.number"`, `"*"` for one level, `"**"` for any depth
     *   (`"**.password"`). An array adds no level.
     *
     * Default: nothing beyond the built-in names. A profile adds names to the default's, and a client can `reveal` a name
     * it needs to see; the config itself takes no `reveal` or `where` (`AM4115`). What a test receives is never changed.
     *
     * @example
     * reporting: { mask: { fields: ["**.password"], headers: ["x-session-id"], query: ["api_token"] } }
     *
     * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#reportingmask
     */
    mask: ReportingMaskSchema.optional(),
    /**
     * How Autometa Report looks and what it adds. The report has one accent, chosen when it is built, and
     * `panels` are modules (relative to the config's folder) that add tabs to it.
     */
    report: z
      .object({
        accent: ReportAccentSchema.optional(),
        panels: z.array(z.string().min(1, "reporting.report.panels takes file paths, not empty strings")).optional(),
      })
      .optional(),
  })
  .optional();

/** A display title: what the report and the CLI show for a group or module (D-183). Never empty. */
const TitleSchema = z.string().min(1, "a title must not be empty");

export const ModuleFormatSchema: z.ZodType<ModuleFormat> = z.enum(["cjs", "esm"]);

export const PartialRootSchema = RootSchema.partial();

type ModuleDeclaration =
  | string
  | {
      readonly name: string;
      readonly title?: string | undefined;
      readonly submodules?: ModuleDeclaration[] | undefined;
    };

/**
 * A module as `modules.groups` writes it: its name (a folder under the group's root), or an object with the name, an
 * optional `title` for display and the `submodules` under it. A bare name cannot carry a title; use `modules.titles`.
 */
const ModuleDeclarationSchema: z.ZodType<ModuleDeclaration> = z.lazy(() =>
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
  /**
   * A folder, relative to the config, whose subfolders are the groups and whose deeper folders are the
   * modules (D-174). Written `groups` entries merge with the discovered ones and win on a clash.
   */
  discover: z.string().min(1).optional(),
  /**
   * The groups and modules, written out. A group's `title` (and a module's, in its object form) is what the report
   * and the CLI show for it; the id, `--group`, `--module` and tags keep the name. Without a title the name shows as
   * written. Example: `groups: { "pos-orders": { root: "src/groups/pos-orders", title: "POS Orders", modules: [{ name: "receipts", title: "Receipts" }] } }`.
   * Reference: `reference/technical/configuration.md`, "Display titles for groups and modules".
   */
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
  /**
   * Display titles for groups and modules, keyed by id: a group by its name (`"pos-orders"`), a module by its group
   * and path (`"pos-orders/receipts"`, or `"pos-orders/receipts/lines"` for a submodule). The way to title a
   * discovered group, or a module written as a bare name, which cannot carry a title itself. Defaults to none: a
   * node shows its name. A key that names no declared group or module is a config error (AM1026). A `title` written
   * on the entry itself wins over the same key here. Example: `titles: { "pos-orders": "POS Orders", "pos-orders/receipts": "Receipts" }`.
   * Reference: `reference/technical/configuration.md`, "Display titles for groups and modules".
   */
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
  /** The spec file, relative to the config's folder. */
  source: z.string().min(1),
  /** `"warn"` loads a spec that breaks the OpenAPI schema and reports the findings as warnings. */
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

/** A requirement on env keys (D-31): a key, or `allOf` / `anyOf` a list of requirements, nested as deep as needed. */
export type EnvRequirementConfig = string | { allOf: EnvRequirementConfig[] } | { anyOf: EnvRequirementConfig[] };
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
  shim: ShimSchema.optional(),
  events: EventsSchema.optional(),
  builder: BuilderConfigSchema.optional(),
  logging: LoggingSchema.optional(),
  reporting: ReporterSchema.optional(),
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
  shim: ShimSchema.optional(),
  events: EventsSchema.optional(),
  builder: BuilderConfigSchema.optional(),
  logging: LoggingSchema.optional(),
  reporting: ReporterSchema.optional(),
  openapi: PartialOpenApiSchema.optional(),
  env: EnvConfigSchema.optional(),
});
