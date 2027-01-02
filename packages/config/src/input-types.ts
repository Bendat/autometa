import type { BuilderConfig } from "./builder-types";

/**
 * What a config is written as: the types `defineConfig` takes, with the comments an editor shows on hover.
 *
 * These are written out rather than inferred from the zod schemas on purpose. TypeScript drops a property's comment when it
 * writes an inferred schema type into a declaration file, so what a user installing the package would hover is these
 * interfaces. `schema-types.check.ts` fails the build if a schema accepts a config that these do not, or the other way round.
 */

/** Every key of `T` optional, and allowed to be written as `undefined`: what an environment's block does to a block. */
type Optionally<T> = { [K in keyof T]?: T[K] | undefined };

/**
 * A unit of time in `test.timeout`: `"ms"` milliseconds, `"s"` seconds, `"m"` minutes or `"h"` hours.
 */
export type TimeUnit = "ms" | "s" | "m" | "h";

/** The `{ value, unit }` form of `test.timeout`. */
export interface TimeoutObjectInput {
  /**
   * The length of the timeout, in `unit`s. Required in this form.
   *
   * @example
   * test: { timeout: { value: 30, unit: "s" } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#test-keys
   */
  value: number;
  /**
   * What `value` counts: `"ms"`, `"s"`, `"m"` or `"h"`. Default: `"ms"`.
   *
   * @example
   * test: { timeout: { value: 2, unit: "m" } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#test-keys
   */
  unit?: TimeUnit | undefined;
}

/** What `test.timeout` takes: milliseconds, a duration string, a `[value, unit]` tuple or a `{ value, unit }` object. */
export type TimeoutInput = number | string | [number, TimeUnit] | TimeoutObjectInput;

/** The `test` block. */
export interface TestInput {
  /**
   * How long one scenario may take before it fails: milliseconds, a duration string (`"500ms"`, `"30s"`, `"2m"`, `"1.5h"`),
   * a `[value, unit]` tuple or a `{ value, unit }` object. Unset by default: the config sets no scenario timeout. A
   * malformed string fails config validation, and the executor converts the setting to the host runner's own format.
   * `retries`, and `repeat` above 1, need one.
   *
   * @example
   * test: { timeout: "30s" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#test-keys
   */
  timeout?: TimeoutInput | undefined;
  /**
   * Which scenarios run: a tag expression a scenario's tags must satisfy. Unset by default, so every scenario runs.
   * `--tags`, `AUTOMETA_TAGS` and `CUCUMBER_FILTER_TAGS` replace it for one run, and an `environments` entry may set its
   * own. Checked by the tag-expression parser at load time. To keep scenarios out of a run whatever selects the rest,
   * use `exclude`, which a selection cannot replace. For example, (`@api` or `@ui`) and not `@slow` runs the API and UI
   * scenarios that are not slow.
   *
   * @example
   * test: { tagFilter: `@smoke` }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#test-keys
   *
   * @see https://bendat.github.io/autometa/docs/how-to/running/tag-filters
   */
  tagFilter?: string | undefined;
  /**
   * Scenarios a run never starts: a tag expression, ANDed as `not (<exclude>)` with whichever selection wins
   * (`--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` or `tagFilter`), so selecting `@smoke` skips a scenario tagged both
   * `@smoke` and `@wip` when this is `"@wip"`. Unset by default, which excludes nothing. An `environments` entry may set its
   * own. `autometa run --no-exclude` (or `AUTOMETA_NO_EXCLUDE=1`) drops it for one run. The run header and
   * `autometa list` name it. Checked by the tag-expression parser at load time. To exclude several tags, write one
   * expression joining them with `or` (`@wip` or `@quarantine`, in one string).
   *
   * @example
   * test: { exclude: "@wip" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#test-keys
   *
   * @see https://bendat.github.io/autometa/docs/how-to/running/tag-filters
   */
  exclude?: string | undefined;
  /**
   * Scenarios a run reports as skipped without running them: a tag expression a scenario's tags are matched against, its
   * feature's, rule's and Examples block's tags included. `"@skip"` by default, so a scenario, rule or feature tagged
   * `@skip` is not run on any host. It applies after the selection: selecting `@skip` with `--tags` still skips those
   * scenarios, and a scenario the selection leaves out is not selected, not skipped. Set your own tag or expression to
   * replace `@skip`, or `""` to turn the rule off, which runs them. An `environments` entry may set its own. Checked by
   * the tag-expression parser at load time. Tags are matched as they are written, so `@Skip` is not `@skip`.
   *
   * @example
   * test: { skipTag: "@wip" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#test-keys
   *
   * @see https://bendat.github.io/autometa/docs/how-to/running/tag-filters
   */
  skipTag?: string | undefined;
  /**
   * What the standalone runtime does with a step's `console.log`, `info`, `debug`, `warn` and `error` (D-134): `capture`
   * (the default) turns each call into a log entry of the step or hook that made it, shown under that step when its
   * scenario ends; `inherit` leaves the console alone, so a call writes at once. `AUTOMETA_CONSOLE=inherit` does the
   * same for one run. Vitest, Jest and Playwright capture the console themselves and ignore it.
   *
   * @example
   * test: { console: "inherit" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#test-keys
   */
  console?: "capture" | "inherit" | undefined;
  /**
   * How many more times to run a scenario that fails: a whole number, 0 (no retries) by default. Needs `timeout` (`AM1022` without one).
   * `AUTOMETA_RETRIES` and `autometa run --retries <n>` override it.
   *
   * @example
   * test: { retries: 2, timeout: "30s" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#test-keys
   */
  retries?: number | undefined;
  /**
   * How many times to run each scenario in one run: a whole number, 1 (once) by default. Every repetition must pass.
   * Needs `timeout` when above 1. `AUTOMETA_REPEAT` and `autometa run --repeat <n>` override it.
   *
   * @example
   * test: { repeat: 20, timeout: "30s" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#test-keys
   */
  repeat?: number | undefined;
  /**
   * How many worker processes run feature files on the standalone runtime: a whole number of 1 or more, or `"auto"` (half
   * the processors, at least 1). 1 (the default) runs in the command's own process. `AUTOMETA_WORKERS` and
   * `autometa run --workers <n|auto>` override it. Vitest, Jest and Playwright ignore it.
   *
   * @example
   * test: { workers: 4 }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#test-keys
   */
  workers?: number | "auto" | undefined;
  /**
   * The feature files that run last and alone when the run has workers: paths or globs relative to the folder of the
   * config file, each naming a file or a folder (`"."` is the whole project, `../shared/features` a root outside it).
   * The same as a `@serial` tag in the file. Unset by default: no file is serial. With one worker it changes nothing.
   * An entry that matches no feature file warns with AM1027; one that names no path (empty, blank, `"/"`) is refused
   * with AM1029 when the config resolves.
   *
   * @example
   * test: { workers: 4, serial: ["features/billing", "features/payments/refund.feature"] }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#test-keys
   */
  serial?: string[] | undefined;
}

/** The named keys of `roots`. */
export interface RootsBase {
  /**
   * Where the `.feature` files are: files, folders or globs, absolute or relative to the folder that holds the config.
   * Required, unless `modules.relativeRoots` gives `features` and `steps` and `roots` is left out.
   *
   * @example
   * roots: { features: ["features"], steps: ["src/suite.ts"] }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#roots-keys
   */
  features: string[];
  /**
   * The modules that make the suite tree: the root file, the node files and any other step file. Files, folders or globs,
   * relative to the folder that holds the config. Required, as `features` is.
   *
   * @example
   * roots: { features: ["features"], steps: ["src/suite.ts", "src/steps"] }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#roots-keys
   */
  steps: string[];
  /**
   * Helper and shared-setup modules, loaded before `steps`. Default: none. Any other key of `roots` is a root of your own,
   * an array of paths loaded for their side effects; the standalone runtime loads `parameterTypes`, `support`, `hooks`
   * and `app` in that order, then `steps`.
   *
   * @example
   * roots: { features: ["features"], steps: ["src/suite.ts"], support: ["src/support"] }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#roots-keys
   */
  support?: string[] | undefined;
}

/** `roots`: the named keys, and any other key as a root of your own (an array of paths). */
export type RootsInput = RootsBase & { [name: string]: string[] };

/** `roots` as an environment writes it: every key optional. */
export type PartialRootsInput = Optionally<RootsBase> & { [name: string]: string[] };

/** The named keys of `modules.relativeRoots`. */
export interface RelativeRootsBase {
  /**
   * Where a module's `.feature` files are, relative to the module's folder. Default: none.
   *
   * @example
   * modules: { relativeRoots: { features: ["features"] } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#module-keys
   */
  features?: string[] | undefined;
  /**
   * Where a module's step files are, relative to the module's folder. Default: none.
   *
   * @example
   * modules: { relativeRoots: { steps: ["steps"] } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#module-keys
   */
  steps?: string[] | undefined;
  /**
   * A module's helper and shared-setup modules, relative to the module's folder. Default: none. Any other key is a root of
   * your own, an array of paths that is expanded for each module as these are.
   *
   * @example
   * modules: { relativeRoots: { support: ["support"] } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#module-keys
   */
  support?: string[] | undefined;
}

/** `modules.relativeRoots`: the named keys, and any other key as a root of your own. */
export type RelativeRootsInput = RelativeRootsBase & { [name: string]: string[] };

/** The `modules.hoistedFeatures` block. */
export interface HoistedFeaturesInput {
  /**
   * `"tag"` leaves a hoisted feature at the root unless it carries an `@scope(<group>:<modulePath>)` tag; `"directory"` reads the group and module
   * from the folders under the `roots.features` entry. Default: `"tag"`.
   *
   * @example
   * modules: { hoistedFeatures: { scope: "directory" } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#hoisted-feature-scoping
   */
  scope?: "tag" | "directory" | undefined;
  /**
   * In `"directory"` mode, whether a folder that names no declared group or module is an error (`true`, `AM2108`) or leaves
   * the feature on the nearest node that is declared (`false`). Default: `true`.
   *
   * @example
   * modules: { hoistedFeatures: { scope: "directory", strict: false } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#hoisted-feature-scoping
   */
  strict?: boolean | undefined;
}

/** A module written as an object. */
export interface ModuleObjectInput {
  /**
   * The module's name: a folder under the group's `root`, or a path of folders. Required.
   *
   * @example
   * modules: [{ name: "orders", submodules: ["cancellations"] }]
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#module-keys
   */
  readonly name: string;
  /**
   * What the report and the CLI show for the module. Default: the module's name. Never empty. A module written as a bare
   * name cannot carry one: use `modules.titles`.
   *
   * @example
   * modules: [{ name: "receipts", title: "Receipts" }]
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#display-titles-for-groups-and-modules
   */
  readonly title?: string | undefined;
  /**
   * The modules under this one, written the same way. Default: none. A submodule's id is the module's path then its own
   * name (`orders/cancellations`).
   *
   * @example
   * modules: [{ name: "orders", submodules: ["cancellations", { name: "refunds", title: "Refunds" }] }]
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#module-keys
   */
  readonly submodules?: ModuleDeclarationInput[] | undefined;
}

/** A module as `modules.groups` writes it: its name, or an object with the name, a `title` and `submodules`. */
export type ModuleDeclarationInput = string | ModuleObjectInput;

/** One group of `modules.groups`. */
export interface GroupInput {
  /**
   * The group's folder, relative to the config's folder. Required.
   *
   * @example
   * modules: { groups: { orders: { root: "src/groups/orders", modules: [] } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#module-keys
   */
  root: string;
  /**
   * What the report and the CLI show for the group. Default: the group's name. Never empty.
   *
   * @example
   * modules: { groups: { "pos-orders": { root: "src/groups/pos-orders", title: "POS Orders" } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#display-titles-for-groups-and-modules
   */
  title?: string | undefined;
  /**
   * The group's modules, each a name or an object with the name, a `title` and `submodules`. Default: none (`[]`).
   *
   * @example
   * modules: { groups: { orders: { root: "src/groups/orders", modules: ["menu", { name: "refunds", title: "Refunds" }] } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#module-keys
   */
  modules?: ModuleDeclarationInput[] | undefined;
}

/** The `modules` block. */
export interface ModulesInput {
  /**
   * Which steps a feature can use: `"global"` lets every feature use every step (the feature's own node's first), and
   * `"scoped"` lets a feature use the root's steps and those of its own group and module, never a sibling's. Default:
   * `"global"`. Scoping applies once at least one group is declared. An environment that writes `modules` replaces the
   * default's whole block.
   *
   * @example
   * modules: { stepScoping: "scoped" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#module-keys
   */
  stepScoping?: "global" | "scoped" | undefined;
  /**
   * How a feature that sits outside every group and module folder (a hoisted one) is placed, when `stepScoping` is
   * `"scoped"`. Default: `{ scope: "tag", strict: true }`.
   *
   * @example
   * modules: { stepScoping: "scoped", hoistedFeatures: { scope: "directory" } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#hoisted-feature-scoping
   */
  hoistedFeatures?: HoistedFeaturesInput | undefined;
  /**
   * The roots every module has, written relative to the module's own folder. Each key's paths are joined to the folder of
   * every module that `-g` and `-m` select (every module when neither is given) and put in front of the same key of
   * `roots`. Default: none, so `roots` is used as written.
   *
   * @example
   * modules: { relativeRoots: { features: ["features"], steps: ["steps"] } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#module-keys
   */
  relativeRoots?: RelativeRootsInput | undefined;
  /**
   * A folder, relative to the config, whose subfolders are the groups and whose deeper folders are the modules (D-174).
   * Written `groups` entries merge with the discovered ones and win on a clash. Default: unset, so only the groups written
   * in `groups` exist. The folder must exist (`AM1025`).
   *
   * @example
   * modules: { discover: "src/groups" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#discover-groups-and-modules-from-folders
   */
  discover?: string | undefined;
  /**
   * The groups and modules, written out, by group name. A group's `title` (and a module's, in its object form) is what the
   * report and the CLI show for it; the id, `--group`, `--module` and tags keep the name. Default: none (a group written here
   * merges with the discovered ones). Without a title the name shows as written.
   *
   * @example
   * modules: { groups: { "pos-orders": { root: "src/groups/pos-orders", title: "POS Orders", modules: [{ name: "receipts", title: "Receipts" }] } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#module-keys
   */
  groups?: Record<string, GroupInput> | undefined;
  /**
   * Display titles for groups and modules, keyed by id: a group by its name (`"pos-orders"`), a module by its group and path
   * (`"pos-orders/receipts"`, or `"pos-orders/receipts/lines"` for a submodule). The way to title a discovered group, or a
   * module written as a bare name, which cannot carry a title itself. Default: none: a node shows its name. A key that names
   * no declared group or module is a config error (`AM1026`). A `title` written on the entry itself wins over the same key here.
   *
   * @example
   * modules: { titles: { "pos-orders": "POS Orders", "pos-orders/receipts": "Receipts" } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#display-titles-for-groups-and-modules
   */
  titles?: Record<string, string> | undefined;
  /**
   * Module folders that belong to no group, written as paths relative to the config's folder. Each is a module whose id is
   * its path, and `relativeRoots` is applied to it like any other. Default: none.
   *
   * @example
   * modules: { explicit: ["src/shared/payments"] }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#module-keys
   */
  explicit?: string[] | undefined;
}

/** The `logging` block. */
export interface LoggingInput {
  /**
   * Print one line per request, response and error of the shared `@autometa/http` client. Default: `false`. `autometa run`
   * registers the logging plugin for you; under the Vitest plugin or the Jest transformer you register it yourself.
   *
   * @example
   * logging: { http: true }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#logginghttp
   */
  http?: boolean | undefined;
  /**
   * Wrap each step's console output in `console.group("<keyword> <text>")`, so it nests under the step that wrote it.
   * Default: `false`. The standalone runtime captures the console already and ignores it.
   *
   * @example
   * logging: { groupSteps: true }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#logginggroupsteps
   */
  groupSteps?: boolean | undefined;
}

/** The `reporting.terminal` block. */
export interface TerminalInput {
  /**
   * Which log entries (what a step wrote with `log(...)` or the console) a scenario that passed shows: `"auto"`, `"all"`
   * or `"failed"`. `"auto"` shows the console's entries and the `warn` and `error` ones, `"all"` shows every entry, and
   * `"failed"` shows none: only a scenario that did not pass shows its entries. Default: `"auto"`.
   *
   * @example
   * reporting: { terminal: { logs: "all" } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#reporting-keys
   */
  logs?: "auto" | "all" | "failed" | undefined;
}

/** The named keys of `reporting.mask`. */
export interface ReportingMaskKeys {
  /**
   * Header names to mask, without regard to case, on requests and responses. Default: none beyond the built-in credential
   * headers (`authorization`, `cookie` and the rest).
   *
   * @example
   * reporting: { mask: { headers: ["x-session-id"] } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#reportingmask
   */
  headers?: string[] | undefined;
  /**
   * Query parameter names to mask in every recorded URL. Default: none beyond the signed-URL parameters, which are always
   * masked.
   *
   * @example
   * reporting: { mask: { query: ["api_token"] } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#reportingmask
   */
  query?: string[] | undefined;
  /**
   * JSON paths in request and response bodies to mask: keys joined by `.`, `*` for one level and `**` for any number of
   * levels. An array adds no level. Default: none.
   *
   * @example
   * reporting: { mask: { fields: ["data.card.number", "**.password"] } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#reportingmask
   */
  fields?: string[] | undefined;
}

/** `reporting.mask`. `reveal` and `where` belong to a client or a request, never to the config (`AM4115`). */
export type ReportingMaskInput = ReportingMaskKeys & { [key: string]: unknown };

/** The `reporting.report` block. */
export interface ReportInput {
  /**
   * The accent colour of the report, which marks links, focus and selection, never a status: `"indigo"`, `"blue"`,
   * `"cyan"`, `"ink"`, `"plum"`, `"magenta"` or `"orange"`. Default: `"indigo"`. `autometa-report --accent` wins over it.
   *
   * @example
   * reporting: { report: { accent: "orange" } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#reportingreportaccent
   */
  accent?: "indigo" | "blue" | "cyan" | "ink" | "plum" | "magenta" | "orange" | undefined;
  /**
   * Modules that add tabs to the report, as paths relative to the folder that holds the config. `autometa-report` bundles
   * them into the report file, so it is still one file. A module's default export is `{ apiVersion: 1, register(api) { ... } }`,
   * and `register` calls `api.registerPanel({ id, level, title, render })` once for each tab (`level` is `"run"`,
   * `"node"`, `"feature"` or `"scenario"`; `render(context)` returns what the tab shows, drawn with `api.h`). Default:
   * none, so the report has only its own tabs. A profile that lists panels names the whole set.
   *
   * @example
   * // autometa.config.ts
   * reporting: { report: { panels: ["report/owners.panel.ts"] } }
   *
   * // report/owners.panel.ts
   * import type { PanelModule } from "@autometa/report";
   *
   * const panel: PanelModule = {
   *   apiVersion: 1,
   *   register(api) {
   *     api.registerPanel({
   *       id: "owners",
   *       level: "run",
   *       title: "Owners",
   *       render: (context) => api.h("p", null, `${context.scenarios.length} scenarios`),
   *     });
   *   },
   * };
   *
   * export default panel;
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#reportingreportpanels
   */
  panels?: string[] | undefined;
}

/** `reporting.ciGroups`: a CI provider's log groups, `auto` to read the environment, or `off`. */
export type CiGroupsInput = "auto" | "off" | "github" | "gitlab" | "azure";

/** The `reporting` block. */
export interface ReportingInput {
  /**
   * Whether `autometa run --standalone` folds each passed scenario's output into a CI log group, leaving a failed one
   * open. `auto` (the default) picks GitHub Actions, GitLab or Azure Pipelines from the environment; `off` writes the
   * plain report; `"github"`, `"gitlab"` or `"azure"` uses that provider's syntax wherever the run is. `--ci-groups` wins
   * over it.
   *
   * @example
   * reporting: { ciGroups: "off" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#reportingcigroups
   */
  ciGroups?: CiGroupsInput | undefined;
  /**
   * What the terminal prints as a run goes (the standalone runtime's report). `logs` is which entries a step wrote
   * with `log(...)` a scenario that passed shows: `auto` (the default) shows the console's and the `warn` and `error`
   * ones, `all` every entry, `failed` only those of a scenario that did not pass. Default: `{ logs: "auto" }`.
   *
   * @example
   * reporting: { terminal: { logs: "failed" } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#reporting-keys
   */
  terminal?: TerminalInput | undefined;
  /**
   * Names of environment variables whose values are masked from the start of every run (D-96 item 3). The names
   * are committed with the config, so a literal value is refused: the message never repeats the entry. Default: none. A
   * profile adds names to the default's list.
   *
   * @example
   * reporting: { redact: ["CAFE_RELAY_ADDRESS"] }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#reportingredact
   */
  redact?: string[] | undefined;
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
  mask?: ReportingMaskInput | undefined;
  /**
   * How Autometa Report looks and what it adds: its `accent` colour and the `panels` that add tabs to it. Default: none, so
   * the report keeps its own accent and only its own tabs. `autometa-report` reads it under the profile that applies.
   *
   * @example
   * reporting: { report: { accent: "orange", panels: ["report/owners.panel.ts"] } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#reporting-keys
   */
  report?: ReportInput | undefined;
}

/** One spec of `openapi.specs`. */
export interface OpenApiSpecInput {
  /**
   * The spec file, YAML or JSON, relative to the folder that holds the config (it may be outside the project). Required.
   *
   * @example
   * openapi: { specs: { cafe: { source: "specs/cafe.yaml" } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#openapi-specs
   */
  source: string;
  /**
   * What to do with a spec that breaks the OpenAPI schema: `"error"` stops, and `"warn"` loads it and reports the findings as
   * warnings. Default: `"error"`.
   *
   * @example
   * openapi: { specs: { cafe: { source: "specs/cafe.yaml", validate: "warn" } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#openapi-specs
   */
  validate?: "error" | "warn" | undefined;
}

/** The `openapi` block. */
export interface OpenApiInput {
  /**
   * The OpenAPI specs of the project, by name, which `autometa generate openapi` writes typed code for. A name may use
   * letters, digits, `.`, `_` and `-`, and starts with a letter or digit. Default: none. A profile merges by name.
   *
   * @example
   * openapi: { specs: { cafe: { source: "specs/cafe.yaml" }, shop: { source: "specs/shop.json", validate: "warn" } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#openapi-specs
   */
  specs?: Record<string, OpenApiSpecInput> | undefined;
}

/** The `openapi` block as an environment writes it. */
export interface PartialOpenApiInput {
  /**
   * The OpenAPI specs a profile changes, by name: a name the default has changes only the keys given, and a name the default
   * does not have must give its `source` (`AM4416`). Default: none.
   *
   * @example
   * environments: { staging: { openapi: { specs: { cafe: { source: "specs/cafe.staging.yaml" } } } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#openapi-specs
   */
  specs?: Record<string, Optionally<OpenApiSpecInput>> | undefined;
}

/** A requirement met when every one in the list is met. */
export interface AllOfRequirement {
  /**
   * Met when every requirement in the list is met. Required in this form, and at least one entry.
   *
   * @example
   * env: { requirements: { payments: { allOf: ["CAFE_TOKEN", "CAFE_URL"] } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#env
   */
  allOf: EnvRequirementConfig[];
}

/** A requirement met when at least one in the list is met. */
export interface AnyOfRequirement {
  /**
   * Met when at least one requirement in the list is met. Required in this form, and at least one entry.
   *
   * @example
   * env: { requirements: { gateway: { anyOf: ["STRIPE_KEY", "ADYEN_KEY"] } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#env
   */
  anyOf: EnvRequirementConfig[];
}

/** A requirement on env keys (D-31): a key, or `allOf` / `anyOf` a list of requirements, nested as deep as needed. */
export type EnvRequirementConfig = string | AllOfRequirement | AnyOfRequirement;

/** The `env` block. */
export interface EnvInput {
  /**
   * Named requirement sets, which a node of the suite tree names with `requires: "<name>"`. A requirement is an env key, or
   * `{ allOf: [...] }` or `{ anyOf: [...] }` of requirements, nested as deep as needed. Default: none. A profile adds to
   * the default's sets by name.
   *
   * @example
   * env: { requirements: { payments: { allOf: ["CAFE_TOKEN", "CAFE_URL"] }, loyalty: "CAFE_LOYALTY_KEY" } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#env
   */
  requirements?: Record<string, EnvRequirementConfig> | undefined;
  /**
   * What a scenario does when its node's requirement is not met: `"skip"` shows it as skipped, with the reason, and `"fail"`
   * fails it (for CI profiles). Default: `"skip"`.
   *
   * @example
   * environments: { ci: { env: { onMissing: "fail" } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#env
   */
  onMissing?: "skip" | "fail" | undefined;
}

/** Milliseconds, or a duration string such as `"30s"` or `"5m"`. */
export type PerfDurationInput = number | string;

/** A stage of an open load: how long it lasts, and the arrival rate a second it ends at. */
export interface PerfStageInput {
  /**
   * How long the stage lasts: milliseconds or a duration string. Required.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "open", stages: [{ duration: "1m", target: 20 }], maxVus: 40 } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  duration: PerfDurationInput;
  /**
   * The arrival rate a second the stage ends at; the rate changes linearly from the stage before (from 0 for the first).
   * Required.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "open", stages: [{ duration: "1m", target: 20 }, { duration: "4m", target: 20 }], maxVus: 40 } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  target: number;
}

/** A closed load: virtual users, each running one iteration after another. */
export interface PerfClosedModelInput {
  /**
   * `"closed"`: a fixed number of virtual users, each starting its next iteration when the last ends. Required.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 10, iterations: 50 } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  kind: "closed";
  /**
   * How many virtual users run at once. Required. At most `perf.limits.vus` (default 100).
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 10, duration: "2m" } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  vus: number;
  /**
   * How many iterations each virtual user runs. One of `iterations` and `duration` is required.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 10, iterations: 50 } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  iterations?: number | undefined;
  /**
   * How long the virtual users keep starting iterations. One of `iterations` and `duration` is required.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 10, duration: "2m" } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  duration?: PerfDurationInput | undefined;
  /**
   * One iteration every so long per virtual user: an iteration is due at the start of its slot, and one that starts late
   * counts its latency from when it was due. Default: unset, so each iteration starts when the last ends.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 10, duration: "2m", pacing: "2s" } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  pacing?: PerfDurationInput | undefined;
}

/** An open load: iterations arriving at a rate, whatever the target's speed. */
export interface PerfOpenModelInput {
  /**
   * `"open"`: iterations arrive at a rate a second, each taken by a free virtual user. Required.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "open", rate: 20, duration: "5m", maxVus: 40 } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  kind: "open";
  /**
   * Arrivals a second, for `duration`. Give `rate` and `duration`, or `stages`. Unset by default.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "open", rate: 20, duration: "5m", maxVus: 40 } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  rate?: number | undefined;
  /**
   * How long arrivals keep coming at `rate`. Give `rate` and `duration`, or `stages`. Unset by default.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "open", rate: 20, duration: "5m", maxVus: 40 } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  duration?: PerfDurationInput | undefined;
  /**
   * A rate that ramps: each stage ends at its `target` rate. Give `rate` and `duration`, or `stages`. Unset by default.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "open", stages: [{ duration: "1m", target: 20 }, { duration: "4m", target: 20 }], maxVus: 40 } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  stages?: PerfStageInput[] | undefined;
  /**
   * The most virtual users at once. An arrival with none free waits; when as many wait as there are users, the next is
   * dropped and counted. Required.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "open", rate: 20, duration: "5m", maxVus: 40 } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  maxVus: number;
}

/** A bound on a metric: a comparison and a figure, or `below` with what to do when it is crossed. */
export type PerfBoundInput =
  | string
  | {
      /**
       * The figure the metric must stay below: `"1s"`, `"300ms"`, `"1%"`. Required in this form.
       *
       * @example
       * environments: {
       *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, thresholds: { operations: { createOrder: { p99: { below: "1s", stopOnFail: true } } } } } },
       * }
       *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
       */
      below: string;
      /**
       * Stop the load when the bound keeps failing: checked once a second on the figures so far, once `delay` has
       * passed, it stops the load (exit code 8) when the bound has failed on every check for `hold`. `true` takes a
       * 30s delay and a 10s hold; an object sets them. Default: `false`.
       *
       * @example
       * environments: {
       *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, thresholds: { run: { errorRate: { below: "5%", stopOnFail: { delay: "1m", hold: "15s" } } } } } },
       * }
       *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
       */
      stopOnFail?: boolean | PerfStopInput | undefined;
    };

/** When `stopOnFail` may stop a load, and for how long a bound must keep failing first (D-207). */
export interface PerfStopInput {
  /**
   * How long into the load before the bound is checked, in ms or with a unit. Default: `"30s"`.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, thresholds: { run: { errorRate: { below: "5%", stopOnFail: { delay: "1m" } } } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  delay?: number | string | undefined;
  /**
   * How long the bound must fail on every check before the load stops, in ms or with a unit. A check it passes starts
   * the count again. Default: `"10s"`.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, thresholds: { run: { errorRate: { below: "5%", stopOnFail: { hold: "20s" } } } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  hold?: number | string | undefined;
}

/**
 * Bounds grouped by what they bound, each by metric: `p50`, `p90`, `p95`, `p99`, `p99.9`, `max` and `mean` (latency),
 * `errorRate` and `errors`; `rate` too for the run and a scenario, and `dropped` for the run. A failed one fails the run
 * (exit code 8); a metric the target does not have is refused. They are the load's, or one period's.
 */
export interface PerfPeriodThresholdsInput {
  /**
   * Bounds on the whole run, by metric. Default: `{ errorRate: "< 1%" }` when no threshold is declared at all.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, thresholds: { run: { errorRate: "< 1%", dropped: "= 0" } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  run?: Record<string, PerfBoundInput> | undefined;
  /**
   * Bounds on a scenario, by its name as the summary shows it (`"Ordering › Order a drink"`), then by metric. Unset by
   * default.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, thresholds: { scenarios: { "Ordering › Order a drink": { p95: "< 500ms", rate: ">= 5" } } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  scenarios?: Record<string, Record<string, PerfBoundInput>> | undefined;
  /**
   * Bounds on a step, by its definition's expression, so a bound holds wherever the step is used and whatever its
   * arguments, then by metric. Unset by default.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, thresholds: { steps: { "I place an order for {string}": { p95: "< 300ms" } } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  steps?: Record<string, Record<string, PerfBoundInput>> | undefined;
  /**
   * Bounds on an HTTP operation, by its key (the `operationId`, else `METHOD template`, else the step and method), then by
   * metric. Unset by default.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, thresholds: { operations: { createOrder: { p99: { below: "1s", stopOnFail: true } } } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  operations?: Record<string, Record<string, PerfBoundInput>> | undefined;
}

/** The load's thresholds: bounds on the whole load, and under `periods` bounds on one period's figures. */
export interface PerfThresholdsInput extends PerfPeriodThresholdsInput {
  /**
   * Bounds on a period of `perf.periods`, by its name, each with the shape of the load's own (`run`, `scenarios`,
   * `steps`, `operations`) and judged on that period's figures only. With `stopOnFail`, a bound is checked only while its
   * period is open, and its `delay` is counted from the period's start. A period in which nothing was measured fails its bounds. Unset by default.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, duration: "5m" }, periods: { "after the ramp": { from: "1m", to: "5m" } }, thresholds: { periods: { "after the ramp": { operations: { createOrder: { p95: "< 500ms" } } } } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  periods?: Record<string, PerfPeriodThresholdsInput> | undefined;
}

/** Ceilings on what the load may ask for: asking for more is a usage error until the ceiling is raised here. */
export interface PerfLimitsInput {
  /**
   * The most virtual users. Default: 100.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, limits: { vus: 250 } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  vus?: number | undefined;
  /**
   * The highest arrival rate a second. Default: 200.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, limits: { rate: 500 } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  rate?: number | undefined;
  /**
   * The longest load. Default: `"15m"`.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, limits: { duration: "1h" } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  duration?: PerfDurationInput | undefined;
}

/** A load group: scenarios with a model of their own, run alongside the other groups. */
export interface PerfGroupInput {
  /**
   * The scenarios of the group: a tag expression over the scenarios the load runs (those tagged for it). Required. Each
   * of those scenarios must be selected by exactly one group (AM3610).
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], groups: { feed: { select: "@feed", model: { kind: "open", rate: 200, duration: "5m", maxVus: 50 } } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  select: string;
  /**
   * The group's own shape: a closed load of virtual users, or an open load of arrivals a second. Required.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], groups: { search: { select: "@search", model: { kind: "closed", vus: 20, duration: "6m" } } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  model: PerfClosedModelInput | PerfOpenModelInput;
  /**
   * When the group starts, from the start of the load: milliseconds or a duration string. It warms up first, then is
   * measured. Default: `0`.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], groups: { feed: { select: "@feed", startAt: "1m", model: { kind: "open", rate: 200, duration: "5m", maxVus: 50 } } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  startAt?: PerfDurationInput | undefined;
  /**
   * How long the group runs its model unmeasured, from its start, before it is measured. Default: `perf.warmUp`.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], groups: { feed: { select: "@feed", warmUp: "15s", model: { kind: "open", rate: 200, duration: "5m", maxVus: 50 } } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  warmUp?: PerfDurationInput | undefined;
}

/** A period of a load: a named window on the load's clock, whose figures are kept and judged by themselves. */
export interface PerfPeriodInput {
  /**
   * When the period opens, from the start of the load (after the untimed smoke run): milliseconds or a duration such as
   * `"0s"` or `"1m30s"`, in whole seconds. Required. An iteration belongs to the period its due time falls in.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, duration: "5m" }, periods: { quiet: { from: "0s", to: "1m" } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  from: PerfDurationInput;
  /**
   * When the period closes: later than `from`, and no later than the load's planned end. Required. An iteration due at
   * `to` itself is not in the period.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, duration: "5m" }, periods: { busy: { from: "1m30s", to: "5m" } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  to: PerfDurationInput;
  /**
   * The period the report compares the others with. At most one period of a load. Unset by default: the report shows each
   * period's figures and compares nothing.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, duration: "5m" }, periods: { quiet: { from: "0s", to: "1m", baseline: true } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  baseline?: true | undefined;
}

/** An environment's load: where it may send, its shape, and what it must meet. Only `autometa perf` reads it. */
export interface PerfInput {
  /**
   * The origins the load may send to, as `scheme://host[:port]`; a leading `*.` on the host matches any subdomain. A request
   * to any other origin is refused before it is sent and stops the run (AM3601). Required, with no default: loopback is not
   * implied.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000", "https://*.staging.example.test"], model: { kind: "closed", vus: 5, iterations: 20 } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  targets: string[];
  /**
   * The load's shape: a closed load of virtual users, or an open load of arrivals a second. Unset by default: give
   * `model`, or `groups`, one of the two.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 10, iterations: 50 } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  model?: PerfClosedModelInput | PerfOpenModelInput | undefined;
  /**
   * Several loads at once, instead of `model`: each group selects its scenarios and runs a model of its own, from its
   * own start. Unset by default: the load is the one `model`.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], groups: { search: { select: "@search", model: { kind: "closed", vus: 20, duration: "6m" } } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  groups?: Record<string, PerfGroupInput> | undefined;
  /**
   * How long the load runs unmeasured after the smoke iterations, so caches and connection pools are warm. Default: `0`.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, warmUp: "15s" } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  warmUp?: PerfDurationInput | undefined;
  /**
   * How long a load waits for the iterations still running when it is stopped, fails or reaches the end of its
   * schedule, and for its tear-down. Those still running then are abandoned and counted, and a tear-down still
   * running is a teardown failure; `0` waits for none. Default: `"30s"`.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, duration: "5m" }, grace: "10s" } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  grace?: PerfDurationInput | undefined;
  /**
   * What a client created without a transport sends with during the load: `"undici"`, about half the CPU a
   * request, or `"fetch"`, as functional runs send. A client given its own transport keeps it. Default: `"undici"`.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, transport: "fetch" } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  transport?: "undici" | "fetch" | undefined;
  /**
   * Which iterations record their assertions, so that an example can list what each step asserted: `"smoke"`, the
   * untimed iteration of each scenario alone, or `"all"`, every iteration, for debugging. Recording costs CPU an
   * iteration, and latencies include it. `--record-assertions` sets `"all"` for one run. Default: `"smoke"`.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, assertionRecords: "all" } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  assertionRecords?: "smoke" | "all" | undefined;
  /**
   * How many processes carry the load, each with its share of the model (D-214). `--workers` overrides it. No more than
   * the load's virtual users. Default: `1`, the process that runs the command.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 40, duration: "5m" }, workers: 4 } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  workers?: number | undefined;
  /**
   * Ceilings on the virtual users, the rate and the length. Default: 100 users, 200 arrivals a second, 15 minutes.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, limits: { vus: 250, duration: "30m" } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  limits?: PerfLimitsInput | undefined;
  /**
   * Named windows on the load's clock, whose figures are kept and judged by themselves, and compared in the report. They
   * may leave gaps and may not overlap (AM3611). Unset by default: the load has none, and none is derived.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, duration: "5m" }, periods: { quiet: { from: "0s", to: "1m", baseline: true }, busy: { from: "1m30s", to: "5m" } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  periods?: Record<string, PerfPeriodInput> | undefined;
  /**
   * What the load must meet, by the run, a scenario, a step or an operation. Default: `run.errorRate < 1%`.
   *
   * @example
   * environments: {
   *   load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 }, thresholds: { run: { errorRate: "< 1%" }, steps: { "I place an order for {string}": { p95: "< 300ms" } } } } },
   * }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  thresholds?: PerfThresholdsInput | undefined;
}

/** The `default` block of a config, as it is written: what `defineConfig` takes. */
export interface ExecutorConfigInput {
  /**
   * Which runtime `autometa run` hands the project to: `"vitest"`, `"jest"` or `"playwright"` start that host, and
   * `"standalone"` is the built-in runtime. Default: unset, which is the built-in runtime too. The Vitest plugin, the Jest
   * transformer and the Playwright loader do not read it.
   *
   * @example
   * default: { runner: "vitest", roots: { features: ["features"], steps: ["src/suite.ts"] } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#the-runner-key
   */
  runner?: "jest" | "vitest" | "playwright" | "standalone" | undefined;
  /**
   * Which scenarios run, how long one may take, and whether a failed one is retried or repeated. Default: unset, so every
   * scenario runs once, with no timeout from the config.
   *
   * @example
   * test: { timeout: "30s", tagFilter: "@smoke", retries: 1 }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#test-keys
   */
  test?: TestInput | undefined;
  /**
   * Where the feature files and the step modules are, as paths relative to the folder that holds the config. Required, unless
   * `modules.relativeRoots` gives `features` and `steps` and at least one module is declared. Any key besides `features`,
   * `steps` and `support` is a root of your own: an array of paths loaded for their side effects.
   *
   * @example
   * roots: { features: ["features"], steps: ["src/suite.ts"] }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#roots-keys
   */
  roots?: RootsInput | undefined;
  /**
   * Groups and modules for a monorepo: what `-g` and `-m` select, how steps are scoped and how the report names them.
   * Default: unset, so the project is one module. An environment that writes `modules` replaces the default's whole
   * block, so it repeats the keys it wants to keep.
   *
   * @example
   * modules: { discover: "src/groups", stepScoping: "scoped" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#module-keys
   */
  modules?: ModulesInput | undefined;
  /**
   * Modules loaded for their side effects, to register listeners for the run's lifecycle events, as paths relative to the
   * folder that holds the config. Default: none. An environment's list replaces the default's.
   *
   * @example
   * events: ["src/support/autometa.events.ts"]
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#events-keys
   */
  events?: string[] | undefined;
  /**
   * How the CLI bundles the project's step, support and event files for the standalone runtime. Default: unset, so every
   * `builder` key keeps its own default.
   *
   * @example
   * builder: { format: "esm", sourcemap: "inline" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#builder-keys
   */
  builder?: BuilderConfig | undefined;
  /**
   * Console output Autometa adds on top of your own logs. Default: unset, so both options are off.
   *
   * @example
   * logging: { http: true, groupSteps: true }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#logging
   */
  logging?: LoggingInput | undefined;
  /**
   * What is masked, what the terminal prints and how the report looks. Default: unset, so the built-in masking applies and
   * the report keeps its own look.
   *
   * @example
   * reporting: { redact: ["CAFE_RELAY_ADDRESS"], report: { accent: "plum" } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#reporting-keys
   */
  reporting?: ReportingInput | undefined;
  /**
   * The OpenAPI specs of the project, which `autometa generate openapi` writes typed code for. Default: unset.
   *
   * @example
   * openapi: { specs: { cafe: { source: "specs/cafe.yaml" } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#openapi-specs
   */
  openapi?: OpenApiInput | undefined;
  /**
   * What the suite tree needs of the environment variables: named requirement sets, and what happens when one is not met.
   * Default: unset, so no requirement is declared.
   *
   * @example
   * env: { requirements: { payments: { allOf: ["CAFE_TOKEN", "CAFE_URL"] } }, onMissing: "skip" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#env
   */
  env?: EnvInput | undefined;
}

/** An environment's block: the keys of `default`, with `roots` and `openapi` partial. */
export interface PartialExecutorConfigInput extends Omit<ExecutorConfigInput, "roots" | "openapi"> {
  /**
   * The roots an environment changes: a key it names replaces the default's list for that key, and the others are kept.
   * Default: unset, so the default's roots apply. A profile cannot remove `features` or `steps`.
   *
   * @example
   * environments: { ci: { roots: { features: ["features/smoke"] } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#roots-keys
   */
  roots?: PartialRootsInput | undefined;
  /**
   * The OpenAPI specs an environment changes, by name. Default: unset, so the default's specs apply.
   *
   * @example
   * environments: { staging: { openapi: { specs: { cafe: { source: "specs/cafe.staging.yaml" } } } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#openapi-specs
   */
  openapi?: PartialOpenApiInput | undefined;
  /**
   * The load this environment declares, which `autometa perf -e <name>` runs: its targets, model, ceilings and thresholds.
   * Only an environment has one (`default` refuses it), so an environment without it cannot load. Default: unset.
   *
   * @example
   * environments: { load: { perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 } } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#perf
   */
  perf?: PerfInput | undefined;
}
