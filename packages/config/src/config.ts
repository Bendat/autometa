import { AutomationError, DiagnosticError } from "@autometa/errors";

import { posix as pathPosix, sep } from "node:path";
import { ZodError, z, type ZodTypeAny } from "zod";

import { discoverTree, implicitModuleIds, mergeDiscoveredGroups, trimSlashes } from "./discover";
import { EnvironmentSelector } from "./environment-selector";
import {
  ExecutorConfigSchema,
  PartialExecutorConfigSchema,
  specFolderKey,
} from "./schema";
import {
  ConfigDefinition,
  ConfigDefinitionInput,
  BuilderConfig,
  ExecutorConfig,
  PartialExecutorConfig,
  PartialRootsConfig,
  ModulesConfig,
  ResolveOptions,
  ResolvedConfig,
  RootsConfig,
  TestConfig,
  LoggingConfig,
  ReporterConfig,
  OpenApiConfig,
  OpenApiSpecConfig,
  TimeoutSetting,
} from "./types";

/**
 * A project's configuration, as `defineConfig` returns it: call `resolve` for the settings of one run.
 * The CLI and the host adapters load it from the default export of `autometa.config.ts`.
 */
export class Config {
  private readonly definition: ConfigDefinition;

  /**
   * The object that was passed to `defineConfig`, exactly as written. The schema strips keys it
   * does not know, so this is the only place to find them; see `findUnknownConfigKeys`. Not set
   * for a `Config` built straight from a `ConfigDefinition`.
   */
  readonly source: ConfigDefinitionInput | undefined;

  constructor(definition: ConfigDefinition, source?: ConfigDefinitionInput) {
    this.definition = definition;
    this.source = source;
  }

  /**
   * Works out the settings of one run: the environment's block over `default`, then the run's selections.
   *
   * The environment is `options.environment`, else `AUTOMETA_ENVIRONMENT`, else what `environment(selector)` detects,
   * else `"default"`; a name the config does not define is refused (`AM1005`). The result is frozen.
   *
   * @example
   * const { environment, config: settings } = config.resolve({ environment: "ci" });
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#resolving-a-config
   */
  resolve(options: ResolveOptions = {}): ResolvedConfig {
    const environment = this.resolveEnvironment(options);
    const override = this.definition.environments[environment] ?? {};
    const merged = mergeExecutorConfig(this.definition.default, override);
    const validated = ExecutorConfigSchema.parse(merged);
    rejectBlankSerialEntries(validated.test?.serial);
    const discovery = applyDiscovery(validated, options.baseDir);
    const discovered = applyTitles(discovery.config);
    const expanded = expandModules(discovered, options.modules, options.groups);
    const tagOverride = resolveTagFilterOverride(options.tags, options.env);
    const withTags =
      tagOverride === undefined
        ? expanded
        : applyTagFilterOverride(expanded, tagOverride);
    const resolved = resolveNoExclude(options.noExclude, options.env)
      ? withoutExclude(withTags)
      : withTags;
    return {
      environment,
      // A load is the environment's own: `default` has no `perf`, so nothing merges into it.
      config: deepFreeze(override.perf !== undefined ? { ...resolved, perf: override.perf } : resolved),
      ...(discovery.implicitModules !== undefined ? { implicitModules: Object.freeze([...discovery.implicitModules]) } : {}),
    };
  }

  /**
   * The settings of one run, without the environment's name: `resolve(options).config`.
   *
   * @example
   * const timeout = config.current().test?.timeout;
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#resolving-a-config
   */
  current(options?: ResolveOptions): ExecutorConfig {
    return this.resolve(options).config;
  }

  /**
   * The name of the environment a `resolve` with no options picks.
   */
  get environment(): string {
    return this.resolve().environment;
  }

  /**
   * The settings of one environment by name: `resolve({ environment }).config`. A name the config does not define is
   * refused (`AM1005`).
   *
   * @example
   * const ci = config.forEnvironment("ci");
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#resolving-a-config
   */
  forEnvironment(environment: string): ExecutorConfig {
    return this.resolve({ environment }).config;
  }

  private resolveEnvironment(options: ResolveOptions): string {
    if (options.environment) {
      return this.assertEnvironment(options.environment);
    }
    const fromEnv = resolveEnvironmentOverride(options.env);
    if (fromEnv !== undefined) {
      return this.assertEnvironment(fromEnv);
    }
    const detected = this.definition.selector.resolve();
    return this.assertEnvironment(detected);
  }

  private assertEnvironment(environment: string): string {
    if (environment === "default") {
      return environment;
    }
    if (!this.definition.environments[environment]) {
      const available = [
        "default",
        ...Object.keys(this.definition.environments).filter(
          (name) => name !== "default"
        ),
      ];
      throw unknownEnvironmentError(environment, available);
    }
    return environment;
  }
}

/** The code of an environment name that the config does not define (`-e staging` with no `environments.staging`). */
export const UNKNOWN_ENVIRONMENT_CODE = "AM1005";

/**
 * The error for an environment name the config does not define: `AM1005`, exit code 2. It names the
 * defined environments, and the closest one when a name is a typo away from it.
 */
export const unknownEnvironmentError = (environment: string, available: readonly string[]): DiagnosticError => {
  const closest = available
    .map((name) => ({ name, distance: editDistance(environment, name) }))
    .sort((a, b) => a.distance - b.distance)[0];
  const hint =
    closest !== undefined && closest.distance <= Math.max(1, Math.floor(environment.length / 3))
      ? ` Did you mean "${closest.name}"?`
      : "";
  return new DiagnosticError(
    UNKNOWN_ENVIRONMENT_CODE,
    `Unknown environment "${environment}".${hint} Defined environments: ${available.join(", ")}.`,
    { exitCode: 2 }
  );
};

/** Levenshtein distance, for the "did you mean" hint. */
const editDistance = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(
        (row[j] ?? 0) + 1,
        (next[j - 1] ?? 0) + 1,
        (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    row = next;
  }
  return row[b.length] ?? 0;
};

/**
 * Declares a project's configuration: the default export of `autometa.config.ts`.
 *
 * It takes a `default` block, optional `environments` that override it, and an optional `environment` function that
 * picks one. The `default` block is required, and each other key has its own default. The object is validated at once,
 * and a value of the wrong type is refused with its path (`environments.ci.test.retries`). A key the schema does not
 * know is ignored here and reported by `autometa run`.
 *
 * @example
 * import { defineConfig } from "@autometa/autometa/config";
 *
 * export default defineConfig({
 *   default: { roots: { features: ["features"], steps: ["src/suite.ts"] }, test: { timeout: "30s" } },
 *   environments: { ci: { test: { retries: 2 } } },
 * });
 *
 * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#definition-keys
 */
export const defineConfig = (input: ConfigDefinitionInput): Config => {
  const selector = new EnvironmentSelector();
  selector.defaultTo("default");
  if (input.environment) {
    input.environment(selector);
  }

  refuseDefaultPerf(input.default);
  const defaultConfig = deepFreeze(parseAt(ExecutorConfigSchema, input.default, ["default"]));
  const environments: Record<string, PartialExecutorConfig> = {};

  for (const [name, rawOverride] of Object.entries(input.environments ?? {})) {
    if (!name.trim()) {
      throw new AutomationError("Environment name must be a non-empty string");
    }
    const override = rawOverride
      ? parseAt(PartialExecutorConfigSchema, rawOverride, ["environments", name])
      : {};
    environments[name] = deepFreeze(override);
  }

  return new Config(
    {
      default: defaultConfig,
      environments,
      selector,
    },
    input
  );
};

/**
 * A load is declared by the environment it runs in (design performance-mode PF34): every environment inherits `default`,
 * so a `perf` there would make every environment a load. Refused with its path, as a value of the wrong type is.
 */
const refuseDefaultPerf = (value: unknown): void => {
  if (typeof value === "object" && value !== null && Object.prototype.hasOwnProperty.call(value, "perf")) {
    throw new ZodError([
      {
        code: z.ZodIssueCode.custom,
        path: ["default", "perf"],
        message:
          "perf belongs to an environment, not default: every environment inherits default, so declare the load in its own, environments.<name>.perf",
      },
    ]);
  }
};

/**
 * Parses one part of the config, and puts where the part sits in `defineConfig`'s input in front of each issue's path, so a
 * refusal names `environments.ci.test.exclude` and not just `test.exclude`.
 */
const parseAt = <Schema extends ZodTypeAny>(
  schema: Schema,
  value: unknown,
  at: readonly string[]
): z.output<Schema> => {
  const result = schema.safeParse(value);
  if (result.success) {
    return result.data;
  }
  throw new ZodError(result.error.issues.map((issue) => ({ ...issue, path: [...at, ...issue.path] })));
};

const mergeExecutorConfig = (
  base: ExecutorConfig,
  override: PartialExecutorConfig
): ExecutorConfig => {
  const result = cloneConfig(base);

  if (override.runner) {
    result.runner = override.runner;
  }

  if (override.test !== undefined) {
    result.test = mergeTest(result.test, override.test);
  }

  if (override.roots !== undefined) {
    result.roots = mergeRoots(result.roots, override.roots);
  }

  if (override.modules !== undefined) {
    result.modules = cloneModules(override.modules);
  }

  if (override.events !== undefined) {
    result.events = cloneArray(override.events);
  }

  if (override.builder !== undefined) {
    result.builder = mergeBuilder(result.builder, override.builder);
  }

  if (override.logging !== undefined) {
    result.logging = mergeLogging(result.logging, override.logging);
  }

  if (override.reporting !== undefined) {
    result.reporting = mergeReporting(result.reporting, override.reporting);
  }

  if (override.openapi !== undefined) {
    result.openapi = mergeOpenApi(result.openapi, override.openapi);
  }

  if (override.env !== undefined) {
    // By key: a profile adds or replaces a requirement set and may change `onMissing`, and keeps the rest.
    result.env = {
      ...(result.env ?? {}),
      ...(override.env.onMissing !== undefined ? { onMissing: override.env.onMissing } : {}),
      ...(override.env.requirements !== undefined
        ? { requirements: { ...(result.env?.requirements ?? {}), ...structuredClone(override.env.requirements) } }
        : {}),
    };
  }

  return result;
};
/**
 * Environment variable that selects the config environment (profile) when no explicit
 * `environment` resolve option is given. The CLI sets it on spawned native runners from `-e`.
 */
export const ENVIRONMENT_ENV_VAR = "AUTOMETA_ENVIRONMENT";

/**
 * Resolves the environment name from `AUTOMETA_ENVIRONMENT`.
 * Precedence in `Config.resolve()`: explicit `environment` option, then `AUTOMETA_ENVIRONMENT`,
 * then the config's own `environment(selector)` detectors, then `"default"`.
 */
export const resolveEnvironmentOverride = (
  env: NodeJS.ProcessEnv = process.env
): string | undefined => {
  const value = env[ENVIRONMENT_ENV_VAR];
  if (value == null) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
};

/**
 * Environment variables consulted (in order) for a runtime tag filter override.
 * `CUCUMBER_FILTER_TAGS` is accepted for parity with v0 and other Cucumber tooling.
 */
export const TAG_FILTER_ENV_VARS = [
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
] as const;

const normalizeTagExpression = (
  value: string | undefined | null
): string | undefined => {
  if (value == null) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
};

/**
 * Resolves the runtime tag filter override.
 * Precedence: explicit `tags` option, then `AUTOMETA_TAGS`, then `CUCUMBER_FILTER_TAGS`.
 * Returns undefined when nothing is set so `test.tagFilter` from config applies.
 */
export const resolveTagFilterOverride = (
  explicit?: string,
  env: NodeJS.ProcessEnv = process.env
): string | undefined => {
  const fromOption = normalizeTagExpression(explicit);
  if (fromOption !== undefined) {
    return fromOption;
  }
  for (const name of TAG_FILTER_ENV_VARS) {
    const value = normalizeTagExpression(env[name]);
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
};

/**
 * Environment variable that drops `test.exclude` for a run: `1` or `true`. `autometa run --no-exclude` sets it on the
 * runners it starts, so every host leaves the exclusion out the same way.
 */
export const NO_EXCLUDE_ENV_VAR = "AUTOMETA_NO_EXCLUDE";

/**
 * Whether `test.exclude` is left out of this run: the `noExclude` option when it is given (`--no-exclude`), else
 * `AUTOMETA_NO_EXCLUDE` (`1` or `true`) in `env`.
 */
export const resolveNoExclude = (
  noExclude: boolean | undefined,
  env: NodeJS.ProcessEnv = process.env
): boolean => {
  if (noExclude !== undefined) {
    return noExclude;
  }
  const value = env[NO_EXCLUDE_ENV_VAR]?.trim().toLowerCase();
  return value === "1" || value === "true";
};

const withoutExclude = (config: ExecutorConfig): ExecutorConfig => {
  if (config.test?.exclude === undefined) {
    return config;
  }
  const { exclude: _dropped, ...rest } = config.test;
  return { ...config, test: rest };
};

const applyTagFilterOverride = (
  config: ExecutorConfig,
  tagFilter: string
): ExecutorConfig => ({
  ...config,
  test: { ...(config.test ?? {}), tagFilter },
});

/**
 * `modules.discover` as groups (D-174): the folders under it merged with the written `modules.groups`, and
 * `discover` itself left out, so what everything downstream reads is the same as if the groups had been written.
 */
const applyDiscovery = (
  config: ExecutorConfig,
  baseDir: string | undefined
): { readonly config: ExecutorConfig; readonly implicitModules?: readonly string[] } => {
  const modules = config.modules;
  if (modules?.discover === undefined) {
    return { config };
  }
  const { discover, groups, ...rest } = modules;
  const tree = discoverTree(discover, baseDir);
  const merged = mergeDiscoveredGroups(groups, tree.groups);
  return {
    config: { ...config, modules: { ...rest, groups: merged } },
    implicitModules: implicitModuleIds(merged, groups, tree.withoutNodeFile),
  };
};

/** The code of an entry of `test.serial` that names no path: empty, blank, or only slashes (exit code 2). */
export const SERIAL_BLANK_CODE = "AM1029";

/**
 * The path an entry of `test.serial` names, relative to the project root: whitespace, a leading `./` and trailing slashes
 * left off, and `"."` for the project root (`"./"` is the whole project, not nothing). An entry that names no path, which is
 * empty, blank or only slashes (`"/"` is the root of the disk, not of the project), is `undefined`.
 */
export const serialEntryPath = (entry: string): string | undefined => {
  // A backslash separates folders on Windows and escapes a character in a glob elsewhere.
  const slashed = sep === "\\" ? entry.trim().split("\\").join("/") : entry.trim();
  let end = slashed.length;
  // A loop, not a regular expression: `/\/+$/` backtracks on every run of slashes, which is slow on a long entry.
  while (end > 0 && slashed[end - 1] === "/") {
    end -= 1;
  }
  const written = slashed.slice(0, end);
  if (written === "") {
    return undefined;
  }
  const relative = written.replace(/^(?:\.\/)+/u, "");
  return relative === "" ? "." : relative;
};

const rejectBlankSerialEntries = (serial: readonly string[] | undefined): void => {
  const at = serial?.findIndex((entry) => serialEntryPath(entry) === undefined) ?? -1;
  if (at >= 0) {
    throw new DiagnosticError(
      SERIAL_BLANK_CODE,
      `test.serial[${at}] is ${JSON.stringify(serial?.[at])}, which names no path. An entry is a path or a glob relative to the project root, a file or a folder: write "." for the whole project, or remove the entry.`,
      { exitCode: 2 }
    );
  }
};

/** The code of a `modules.titles` key that names no group or module the config declares (AM1026, exit code 2). */
export const UNKNOWN_TITLE_CODE = "AM1026";

/** Calls `visit` with the id and title of each module declared under `declarations`, submodules included. */
const visitModuleTitles = (
  declarations: readonly ModuleDeclaration[],
  prefix: string,
  visit: (id: string, title: string | undefined) => void
): void => {
  for (const declaration of declarations) {
    const written = typeof declaration === "string" ? declaration : declaration.name;
    const name = trimSlashes(normalizeSlashes(written.trim()));
    if (!name) {
      continue;
    }
    const id = `${prefix}/${name}`;
    const title = typeof declaration === "string" ? undefined : declaration.title;
    visit(id, title);
    if (typeof declaration !== "string" && declaration.submodules) {
      visitModuleTitles(declaration.submodules, id, visit);
    }
  }
};

/**
 * The display titles (D-183): `modules.titles` checked against the groups and modules the config declares, merged
 * with the titles written on the entries (a written title wins over the same id in `titles`). A key that names none
 * of them is AM1026, with the nearest declared id when one is close.
 */
const applyTitles = (config: ExecutorConfig): ExecutorConfig => {
  const modules = config.modules;
  if (!modules) {
    return config;
  }
  const declared = new Set<string>();
  const written: Record<string, string> = {};
  for (const [name, group] of Object.entries(modules.groups ?? {})) {
    declared.add(name);
    if (group.title !== undefined) {
      written[name] = group.title;
    }
    visitModuleTitles(group.modules ?? [], name, (id, title) => {
      declared.add(id);
      if (title !== undefined) {
        written[id] = title;
      }
    });
  }

  const titles = modules.titles ?? {};
  for (const key of Object.keys(titles)) {
    if (!declared.has(key)) {
      throw unknownTitleError(key, [...declared]);
    }
  }
  const merged = { ...titles, ...written };
  if (Object.keys(merged).length === 0) {
    return config;
  }
  return { ...config, modules: { ...modules, titles: merged } };
};

const unknownTitleError = (key: string, declared: readonly string[]): DiagnosticError => {
  const closest = declared
    .map((name) => ({ name, distance: editDistance(key, name) }))
    .sort((a, b) => a.distance - b.distance)[0];
  const hint =
    closest !== undefined && closest.distance <= Math.max(1, Math.floor(key.length / 3))
      ? ` Did you mean "${closest.name}"?`
      : "";
  return new DiagnosticError(
    UNKNOWN_TITLE_CODE,
    `modules.titles names "${key}", which is neither a group nor a module the config declares.${hint} ` +
      'Titles are keyed by group ("pos-orders") or by group and module path ("pos-orders/receipts").',
    { exitCode: 2 }
  );
};

const expandModules = (
  config: ExecutorConfig,
  moduleFilters: readonly string[] | undefined,
  groupFilters: readonly string[] | undefined
): ExecutorConfig => {
  const modulesConfig = config.modules;
  if (!modulesConfig) {
    return config;
  }

  const relativeRoots = modulesConfig.relativeRoots;
  const hasRelativeRoots = !!relativeRoots && Object.keys(relativeRoots).length > 0;
  if (!hasRelativeRoots) {
    const hasDeclaredModules =
      (modulesConfig.groups && Object.keys(modulesConfig.groups).length > 0) ||
      (modulesConfig.explicit && modulesConfig.explicit.length > 0);
    const hasFilters =
      (moduleFilters?.some((m) => m.trim().length > 0) ?? false) ||
      (groupFilters?.some((g) => g.trim().length > 0) ?? false);

    if (hasFilters && !hasDeclaredModules) {
      throw new AutomationError(
        'Module filters were provided, but neither "modules.relativeRoots" nor "modules.groups" is configured. ' +
          'Declare "modules.groups" or "modules.relativeRoots", or remove -m/-g.'
      );
    }

    return config;
  }

  const moduleEntries = collectModuleEntries(modulesConfig);
  if (moduleEntries.length === 0) {
    throw new AutomationError(
      'When "modules" is provided, at least one module must be declared via "groups" or "explicit".'
    );
  }

  const selectedModules = selectModules(moduleEntries, moduleFilters, groupFilters);
  const expandedByKey: Record<string, string[]> = {};

  for (const [key, entries] of Object.entries(relativeRoots)) {
    if (!entries || entries.length === 0) {
      continue;
    }

    const expanded: string[] = [];
    for (const moduleDir of selectedModules) {
      for (const entry of entries) {
        const joined = joinModuleEntry(moduleDir, entry);
        if (joined) {
          expanded.push(joined);
        }
      }
    }

    if (expanded.length > 0) {
      expandedByKey[key] = expanded;
    }
  }

  if (Object.keys(expandedByKey).length === 0) {
    return config;
  }

  const roots = cloneRoots(config.roots);
  for (const [key, expanded] of Object.entries(expandedByKey)) {
    const existing = roots[key] ?? [];
    roots[key] = [...expanded, ...existing];
  }

  return {
    ...config,
    roots,
  };
};

interface ModuleEntry {
  readonly id: string;
  readonly dir: string;
}

type ModuleDeclaration = NonNullable<NonNullable<ModulesConfig["groups"]>[string]["modules"]>[number];

const flattenModuleDeclarations = (
  declarations: readonly ModuleDeclaration[],
  prefix = ""
): string[] => {
  const flattened: string[] = [];

  const walk = (items: readonly ModuleDeclaration[], currentPrefix: string): void => {
    for (const item of items) {
      if (typeof item === "string") {
        const name = trimSlashes(normalizeSlashes(item.trim()));
        if (!name) {
          continue;
        }
        flattened.push(normalizeSlashes(pathPosix.join(currentPrefix, name)));
        continue;
      }

      const name = trimSlashes(normalizeSlashes(item.name.trim()));
      if (!name) {
        continue;
      }

      const nextPrefix = normalizeSlashes(pathPosix.join(currentPrefix, name));
      // Always include the parent module path itself.
      flattened.push(nextPrefix);

      if (item.submodules && item.submodules.length > 0) {
        walk(item.submodules as readonly ModuleDeclaration[], nextPrefix);
      }
    }
  };

  const cleanedPrefix = trimTrailingSlashes(normalizeSlashes(prefix.trim()));
  walk(declarations, cleanedPrefix);

  return Array.from(new Set(flattened));
};

const collectModuleEntries = (modulesConfig: ModulesConfig): ModuleEntry[] => {
  const entries: ModuleEntry[] = [];
  const seen = new Set<string>();

  for (const [groupId, group] of Object.entries(modulesConfig.groups ?? {})) {
    const normalizedGroupId = groupId.trim();
    if (!normalizedGroupId) {
      continue;
    }

    const root = trimTrailingSlashes(normalizeSlashes(group.root.trim()));
    if (!root) {
      continue;
    }

    const modulePaths = flattenModuleDeclarations(group.modules);

    for (const modulePath of modulePaths) {
      const cleaned = trimSlashes(normalizeSlashes(modulePath.trim()));
      if (!cleaned) {
        continue;
      }

      const dir = normalizeSlashes(pathPosix.join(root, cleaned));
      const id = `${normalizedGroupId}/${cleaned}`;
      const key = `${id}::${dir}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      entries.push({ id, dir });
    }
  }

  for (const explicit of modulesConfig.explicit ?? []) {
    const normalized = normalizeSlashes(explicit.trim());
    if (!normalized) {
      continue;
    }
    const id = normalized;
    const key = `${id}::${normalized}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    entries.push({ id, dir: normalized });
  }

  return entries;
};

const selectModules = (
  moduleEntries: readonly ModuleEntry[],
  moduleFilters: readonly string[] | undefined,
  groupFilters: readonly string[] | undefined
): string[] => {
  const options = moduleEntries.map((m) => ({
    id: normalizeSlashes(m.id),
    dir: normalizeSlashes(m.dir),
    group: normalizeSlashes(m.id.split("/")[0] ?? ""),
  }));

  const groupFilterSet = new Set(
    (groupFilters ?? []).map((g) => normalizeSlashes(g.trim())).filter(Boolean)
  );

  const inGroupScope = (candidate: (typeof options)[number]): boolean => {
    if (groupFilterSet.size === 0) {
      return true;
    }
    return groupFilterSet.has(candidate.group);
  };

  const scopedOptions = options.filter(inGroupScope);
  if (groupFilterSet.size > 0 && scopedOptions.length === 0) {
    throw new AutomationError(
      `No modules found for group filter(s): ${Array.from(groupFilterSet).join(", ")}. ` +
        `Available groups: ${Array.from(new Set(options.map((o) => o.group))).filter(Boolean).join(", ")}`
    );
  }

  if (!moduleFilters || moduleFilters.length === 0) {
    return scopedOptions.map((o) => o.dir);
  }

  const scopedGroups = new Set(scopedOptions.map((o) => o.group).filter(Boolean));

  const selected = new Set<string>();

  for (const rawFilter of moduleFilters) {
    const filter = normalizeSlashes(rawFilter.trim());
    if (!filter) {
      continue;
    }

    const parsed = parseModuleSelector(filter, scopedGroups);

    // Exact selector: group/module[/...] or group:module[:...]
    if (parsed) {
      const wantedId = `${parsed.group}/${parsed.modulePath}`;
      const exact = scopedOptions.filter((o) => o.id === wantedId);
      if (exact.length === 0) {
        throw new AutomationError(
          `Module "${rawFilter}" not found. Available modules: ${scopedOptions.map((o) => o.id).join(", ")}`
        );
      }
      const match = exact[0];
      if (match) {
        selected.add(match.dir);
      }
      continue;
    }

    // Path/suffix selector: (must be unambiguous)
    // - "orders" matches "<group>/orders"
    // - "orders/cancellations" matches "<group>/orders/cancellations"
    // - "orders:cancellations" is treated as a path selector (":" => "/")
    const pathSelector = filter.includes(":") ? filter.split(":").join("/") : filter;
    const suffixMatches = scopedOptions.filter((o) => o.id.endsWith(`/${pathSelector}`));
    if (suffixMatches.length === 0) {
      throw new AutomationError(
        `Module "${rawFilter}" not found. Available modules: ${scopedOptions.map((o) => o.id).join(", ")}`
      );
    }
    if (suffixMatches.length > 1) {
      throw new AutomationError(
        `Module filter "${rawFilter}" is ambiguous. Candidates: ${suffixMatches.map((m) => m.id).join(", ")}. ` +
          `Use "<group>/<module>" or "<group>:<module>" to disambiguate.`
      );
    }
    const match = suffixMatches[0];
    if (match) {
      selected.add(match.dir);
    }
  }

  return scopedOptions.map((o) => o.dir).filter((dir) => selected.has(dir));
};

const parseModuleSelector = (
  selector: string,
  knownGroups: ReadonlySet<string>
): { readonly group: string; readonly modulePath: string } | undefined => {
  if (!selector) {
    return undefined;
  }

  // Prefer ':' for deep exact selectors: group:module[:submodule...]
  if (selector.includes(":")) {
    const parts = selector.split(":").map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const group = parts[0];
      if (!group) {
        return undefined;
      }
      if (knownGroups.has(group)) {
        const modulePath = trimSlashes(normalizeSlashes(parts.slice(1).join("/")));
        if (modulePath) {
          return { group, modulePath };
        }
      }
    }
  }

  // Also allow '/' for deep exact selectors: group/module[/submodule...]
  if (selector.includes("/")) {
    const parts = selector.split("/").map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const group = parts[0];
      if (!group) {
        return undefined;
      }
      if (knownGroups.has(group)) {
        const modulePath = trimSlashes(normalizeSlashes(parts.slice(1).join("/")));
        if (modulePath) {
          return { group, modulePath };
        }
      }
    }
  }

  return undefined;
};

const joinModuleEntry = (moduleDir: string, entry: string): string | undefined => {
  const moduleTrimmed = trimTrailingSlashes(normalizeSlashes(moduleDir.trim()));
  if (!moduleTrimmed) {
    return undefined;
  }

  const entryTrimmed = normalizeSlashes(entry.trim());
  if (!entryTrimmed) {
    return undefined;
  }

  const negated = entryTrimmed.startsWith("!");
  const raw = negated ? entryTrimmed.slice(1).trim() : entryTrimmed;

  if (!raw || raw === ".") {
    return negated ? `!${moduleTrimmed}` : moduleTrimmed;
  }

  if (raw.startsWith("/") || /^[A-Za-z]:\//u.test(raw)) {
    return negated ? `!${raw}` : raw;
  }

  const joined = normalizeSlashes(pathPosix.join(moduleTrimmed, raw));
  return negated ? `!${joined}` : joined;
};

const normalizeSlashes = (value: string): string => value.replace(/\\/gu, "/");

/** Drops trailing slashes with a loop: a `/\/+$/` regex backtracks quadratically on long runs of slashes. */
const trimTrailingSlashes = (value: string): string => {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }
  return value.slice(0, end);
};

type LoggingConfigValue = NonNullable<LoggingConfig>;
type ReportingConfigValue = NonNullable<ReporterConfig>;

const mergeTest = (
  base: TestConfig | undefined,
  override: PartialExecutorConfig["test"]
): TestConfig | undefined => {
  if (override === undefined) {
    return base ? cloneTest(base) : undefined;
  }
  const result = base ? cloneTest(base) : {};

  if (override.timeout !== undefined) {
    result.timeout = cloneTimeout(override.timeout);
  }

  if (override.tagFilter !== undefined) {
    result.tagFilter = override.tagFilter;
  }

  if (override.exclude !== undefined) {
    result.exclude = override.exclude;
  }

  if (override.skipTag !== undefined) {
    result.skipTag = override.skipTag;
  }

  if (override.console !== undefined) {
    result.console = override.console;
  }

  if (override.retries !== undefined) {
    result.retries = override.retries;
  }

  if (override.repeat !== undefined) {
    result.repeat = override.repeat;
  }

  if (override.workers !== undefined) {
    result.workers = override.workers;
  }

  if (override.serial !== undefined) {
    result.serial = [...override.serial];
  }

  return Object.keys(result).length === 0 ? undefined : result;
};

const mergeLogging = (
  base: LoggingConfig | undefined,
  override: PartialExecutorConfig["logging"]
): LoggingConfig | undefined => {
  if (override === undefined) {
    return base ? cloneLogging(base) : undefined;
  }

  const result: LoggingConfigValue = base ? cloneLogging(base) : {};

  if (override.http !== undefined) {
    result.http = override.http;
  }

  if (override.groupSteps !== undefined) {
    result.groupSteps = override.groupSteps;
  }

  return Object.keys(result).length === 0 ? undefined : result;
};

const mergeReporting = (
  base: ReporterConfig | undefined,
  override: PartialExecutorConfig["reporting"]
): ReporterConfig | undefined => {
  if (override === undefined) {
    return base ? cloneReporting(base) : undefined;
  }

  const result: ReportingConfigValue = base ? cloneReporting(base) : {};

  if (override.redact !== undefined) {
    // Additive: a profile adds names to the default's, so it can never stop masking a variable the default masks.
    const names = [...new Set([...(result.redact ?? []), ...override.redact])];
    if (names.length > 0) {
      result.redact = names;
    } else {
      delete result.redact;
    }
  }

  if (override.mask !== undefined) {
    // Additive, by category: a profile adds names to the default's, so it can never stop masking a name the default masks.
    const mask: NonNullable<ReportingConfigValue["mask"]> = {};
    for (const kind of ["headers", "query", "fields"] as const) {
      const names = [...new Set([...(result.mask?.[kind] ?? []), ...(override.mask[kind] ?? [])])];
      if (names.length > 0) {
        mask[kind] = names;
      }
    }
    if (Object.keys(mask).length > 0) {
      result.mask = mask;
    } else {
      delete result.mask;
    }
  }

  if (override.report !== undefined) {
    const report = result.report ? { ...result.report } : {};
    if (override.report?.accent !== undefined) {
      report.accent = override.report.accent;
    }
    if (override.report?.panels !== undefined) {
      // Replaces: an environment that lists panels names the whole set.
      report.panels = [...override.report.panels];
    }
    if (Object.keys(report).length > 0) {
      result.report = report;
    } else {
      delete result.report;
    }
  }

  if (override.ciGroups !== undefined) {
    result.ciGroups = override.ciGroups;
  }

  if (override.terminal !== undefined) {
    const terminal = result.terminal ? { ...result.terminal } : {};
    if (override.terminal?.logs !== undefined) {
      terminal.logs = override.terminal.logs;
    }
    if (Object.keys(terminal).length > 0) {
      result.terminal = terminal;
    } else {
      delete result.terminal;
    }
  }

  return Object.keys(result).length === 0 ? undefined : result;
};

/** The code of an `openapi.specs` entry that has no `source` after the environment is merged in. */
export const OPENAPI_MISSING_SOURCE_CODE = "AM4416";

/** The code of two spec names that share an output folder. */
export const OPENAPI_SHARED_FOLDER_CODE = "AM4417";

/** An environment can add a name that differs from a default one only by case: check the merged names. */
const rejectMergedSharedFolders = (names: readonly string[]): void => {
  const seen = new Map<string, string>();
  for (const name of names) {
    const key = specFolderKey(name);
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, name);
      continue;
    }
    throw new DiagnosticError(
      OPENAPI_SHARED_FOLDER_CODE,
      `The OpenAPI specs "${first}" and "${name}" would generate into the same folder on a case-insensitive filesystem. Give them names that differ by more than case.`,
      { exitCode: 2 }
    );
  }
};

/**
 * Specs merge by name: a profile can change one spec's `source` (a different file per environment)
 * or `validate` and leave the others as they are. A profile that names a spec the default does
 * not have must give its `source`.
 */
const mergeOpenApi = (
  base: OpenApiConfig | undefined,
  override: PartialExecutorConfig["openapi"]
): OpenApiConfig | undefined => {
  const specs: Record<string, OpenApiSpecConfig> = {};
  for (const [name, spec] of Object.entries(base?.specs ?? {})) {
    specs[name] = { ...spec };
  }
  for (const [name, change] of Object.entries(override?.specs ?? {})) {
    const merged = { ...specs[name], ...definedOnly(change) };
    if (typeof merged.source !== "string") {
      throw new DiagnosticError(
        OPENAPI_MISSING_SOURCE_CODE,
        `openapi.specs.${name} has no "source". Give the spec file in the default config, or in the environment that adds "${name}".`,
        { exitCode: 2 }
      );
    }
    specs[name] = merged as OpenApiSpecConfig;
  }
  rejectMergedSharedFolders(Object.keys(specs));
  return Object.keys(specs).length === 0 ? undefined : { specs };
};

const definedOnly = <T extends object>(value: T): Partial<T> =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>;

const mergeRoots = (
  base: RootsConfig,
  override: PartialRootsConfig | undefined
): RootsConfig => {
  const result = cloneRoots(base);

  if (!override) {
    return result;
  }

  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) {
      continue;
    }
  result[key] = cloneArray(value);
  }

  if (!result.features) {
    throw new AutomationError(
      'Environment overrides removed required root "features"'
    );
  }

  if (!result.steps) {
    throw new AutomationError(
      'Environment overrides removed required root "steps"'
    );
  }

  return result;
};

const mergeBuilder = (
  base: BuilderConfig | undefined,
  override: BuilderConfig | undefined
): BuilderConfig | undefined => {
  if (override === undefined) {
    return base ? cloneBuilder(base) : undefined;
  }

  const result = base ? cloneBuilder(base) : {};

  if (override.format !== undefined) {
    result.format = override.format;
  }

  if (override.target !== undefined) {
    result.target = Array.isArray(override.target)
      ? [...override.target]
      : override.target;
  }

  if (override.sourcemap !== undefined) {
    result.sourcemap = override.sourcemap;
  }

  if (override.tsconfig !== undefined) {
    result.tsconfig = override.tsconfig;
  }

  if (override.external !== undefined) {
    result.external = cloneArray(override.external);
  }

  if (override.outDir !== undefined) {
    result.outDir = override.outDir;
  }

  if (override.hooks !== undefined) {
    const clonedHooks = cloneBuilderHooks(override.hooks);
    if (clonedHooks) {
      result.hooks = clonedHooks;
    } else {
      delete result.hooks;
    }
  }

  return Object.keys(result).length === 0 ? undefined : result;
};

const cloneConfig = (config: ExecutorConfig): ExecutorConfig => ({
  runner: config.runner,
  roots: cloneRoots(config.roots),
  modules: config.modules ? cloneModules(config.modules) : undefined,
  test: config.test ? cloneTest(config.test) : undefined,
  events: cloneOptionalArray(config.events),
  builder: config.builder ? cloneBuilder(config.builder) : undefined,
  logging: config.logging ? cloneLogging(config.logging) : undefined,
  reporting: config.reporting ? cloneReporting(config.reporting) : undefined,
  openapi: config.openapi ? cloneOpenApi(config.openapi) : undefined,
  env: config.env ? structuredClone(config.env) : undefined,
});

const cloneOpenApi = (config: OpenApiConfig): OpenApiConfig => {
  const specs: NonNullable<OpenApiConfig["specs"]> = {};
  for (const [name, spec] of Object.entries(config.specs ?? {})) {
    specs[name] = { ...spec };
  }
  return config.specs === undefined ? {} : { specs };
};

const cloneRoots = (roots: RootsConfig): RootsConfig => {
  const cloned: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(roots)) {
    if (value) {
  cloned[key] = cloneArray(value);
    }
  }
  return cloned as RootsConfig;
};

const cloneRootRecord = (
  roots: Record<string, readonly string[] | undefined>
): Record<string, string[]> => {
  const cloned: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(roots)) {
    if (!value) {
      continue;
    }
    cloned[key] = cloneArray(value);
  }
  return cloned;
};

const cloneGroups = (
  groups: NonNullable<ModulesConfig["groups"]>
): NonNullable<ModulesConfig["groups"]> => {
  const cloneModuleDeclaration = (value: ModuleDeclaration): ModuleDeclaration => {
    if (typeof value === "string") {
      return value;
    }
    return {
      name: value.name,
      ...(value.title !== undefined ? { title: value.title } : {}),
      submodules: value.submodules
        ? (value.submodules.map((child) => cloneModuleDeclaration(child as ModuleDeclaration)) as ModuleDeclaration[])
        : undefined,
    };
  };

  const cloned: Record<
    string,
    { root: string; title?: string; modules: ModuleDeclaration[] }
  > = {};
  for (const [key, group] of Object.entries(groups)) {
    cloned[key] = {
      root: group.root,
      ...(group.title !== undefined ? { title: group.title } : {}),
      modules: (group.modules ?? []).map((m) => cloneModuleDeclaration(m as ModuleDeclaration)),
    };
  }
  return cloned as NonNullable<ModulesConfig["groups"]>;
};

const cloneModules = (modules: ModulesConfig): ModulesConfig => {
  const clone: ModulesConfig = {};

  if (modules.stepScoping) {
    clone.stepScoping = modules.stepScoping;
  }

  if (modules.hoistedFeatures) {
    clone.hoistedFeatures = {
      ...(modules.hoistedFeatures.scope ? { scope: modules.hoistedFeatures.scope } : {}),
      ...(modules.hoistedFeatures.strict !== undefined ? { strict: modules.hoistedFeatures.strict } : {}),
    };
  }

  if (modules.relativeRoots) {
    clone.relativeRoots = cloneRootRecord(modules.relativeRoots);
  }

  if (modules.discover !== undefined) {
    clone.discover = modules.discover;
  }

  if (modules.groups) {
    clone.groups = cloneGroups(modules.groups);
  }

  if (modules.titles) {
    clone.titles = { ...modules.titles };
  }

  if (modules.explicit) {
    clone.explicit = cloneArray(modules.explicit);
  }

  return clone;
};

const cloneTest = (test: TestConfig): TestConfig => {
  const clone: TestConfig = {};
  if (test.timeout !== undefined) {
    clone.timeout = cloneTimeout(test.timeout);
  }
  if (test.tagFilter !== undefined) {
    clone.tagFilter = test.tagFilter;
  }
  if (test.exclude !== undefined) {
    clone.exclude = test.exclude;
  }
  if (test.skipTag !== undefined) {
    clone.skipTag = test.skipTag;
  }
  if (test.console !== undefined) {
    clone.console = test.console;
  }
  if (test.retries !== undefined) {
    clone.retries = test.retries;
  }
  if (test.repeat !== undefined) {
    clone.repeat = test.repeat;
  }
  if (test.workers !== undefined) {
    clone.workers = test.workers;
  }
  if (test.serial !== undefined) {
    clone.serial = [...test.serial];
  }
  return clone;
};

const cloneLogging = (
  logging: LoggingConfigValue
): LoggingConfigValue => {
  const clone: LoggingConfigValue = {};
  if (logging.http !== undefined) {
    clone.http = logging.http;
  }
  if (logging.groupSteps !== undefined) {
    clone.groupSteps = logging.groupSteps;
  }
  return clone;
};

const cloneReporting = (
  reporting: ReportingConfigValue
): ReportingConfigValue => {
  const clone: ReportingConfigValue = {};
  if (reporting.ciGroups !== undefined) {
    clone.ciGroups = reporting.ciGroups;
  }
  if (reporting.terminal) {
    clone.terminal = { ...reporting.terminal };
  }
  if (reporting.redact) {
    clone.redact = [...reporting.redact];
  }
  if (reporting.mask) {
    clone.mask = {
      ...(reporting.mask.headers ? { headers: [...reporting.mask.headers] } : {}),
      ...(reporting.mask.query ? { query: [...reporting.mask.query] } : {}),
      ...(reporting.mask.fields ? { fields: [...reporting.mask.fields] } : {}),
    };
  }
  if (reporting.report) {
    clone.report = {
      ...reporting.report,
      ...(reporting.report.panels === undefined ? {} : { panels: [...reporting.report.panels] }),
    };
  }
  return clone;
};

const cloneBuilder = (config: BuilderConfig): BuilderConfig => {
  const clone: BuilderConfig = {};

  if (config.format !== undefined) {
    clone.format = config.format;
  }

  if (config.target !== undefined) {
    clone.target = Array.isArray(config.target)
      ? [...config.target]
      : config.target;
  }

  if (config.sourcemap !== undefined) {
    clone.sourcemap = config.sourcemap;
  }

  if (config.tsconfig !== undefined) {
    clone.tsconfig = config.tsconfig;
  }

  if (config.external !== undefined) {
    clone.external = cloneArray(config.external);
  }

  if (config.outDir !== undefined) {
    clone.outDir = config.outDir;
  }

  if (config.hooks) {
    const clonedHooks = cloneBuilderHooks(config.hooks);
    if (clonedHooks) {
      clone.hooks = clonedHooks;
    }
  }

  return clone;
};

const cloneBuilderHooks = (
  hooks: NonNullable<BuilderConfig["hooks"]>
): NonNullable<BuilderConfig["hooks"]> | undefined => {
  const clone: NonNullable<BuilderConfig["hooks"]> = {};

  if (hooks.before && hooks.before.length > 0) {
    clone.before = [...hooks.before];
  }

  if (hooks.after && hooks.after.length > 0) {
    clone.after = [...hooks.after];
  }

  return Object.keys(clone).length === 0 ? undefined : clone;
};

const cloneTimeout = (
  timeout: TimeoutSetting | undefined
): TimeoutSetting | undefined => {
  if (timeout === undefined) {
    return undefined;
  }
  if (typeof timeout === "number" || typeof timeout === "string") {
    return timeout;
  }
  if (Array.isArray(timeout)) {
    const [value, unit] = timeout;
    return [value, unit] as TimeoutSetting;
  }
  return { ...timeout } as TimeoutSetting;
};

const cloneArray = (value: readonly string[]): string[] => [...value];

const cloneOptionalArray = (
  value: readonly string[] | undefined
): string[] | undefined => {
  if (value === undefined) {
    return undefined;
  }
  return [...value];
};

const deepFreeze = <T>(value: T): T => {
  if (value === null || typeof value !== "object") {
    return value;
  }

  const propertyNames = Object.getOwnPropertyNames(value);
  for (const name of propertyNames) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const property = (value as any)[name];
    if (property && typeof property === "object") {
      deepFreeze(property);
    }
  }

  return Object.freeze(value);
};
