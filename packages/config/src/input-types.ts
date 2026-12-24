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

/** The `tracing.export` block: where the run's spans go, when the config says so itself. */
export interface TracingExportInput {
  /**
   * The URL spans are posted to, over OTLP/HTTP. Default: `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, else
   * `OTEL_EXPORTER_OTLP_ENDPOINT` with `/v1/traces`, else `http://localhost:4318/v1/traces`.
   *
   * @example
   * tracing: { export: { endpoint: "http://collector.internal:4318/v1/traces" } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
   */
  endpoint?: string | undefined;
  /**
   * Headers sent with every export, over the ones `OTEL_EXPORTER_OTLP_HEADERS` names. The resolved config is written to
   * the project's cache folder, so give a credential in the variable and not here. Default: none.
   *
   * @example
   * tracing: { export: { headers: { "x-team": "orders" } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
   */
  headers?: Record<string, string> | undefined;
}

/** The `tracing.source` block: where `autometa traces fetch` reads your services' traces from. */
export type TracingSourceInput =
  | {
      /**
       * A backend that answers a `GET` of one trace in OTLP JSON, such as Jaeger. Default: unset; give this or `use`.
       *
       * @example
       * tracing: { source: { otlp: { url: "http://localhost:16686/api/v3/traces/{traceId}" } } }
       *
       * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
       */
      otlp: {
        /**
         * The address of one trace: an `http` or `https` URL holding `{traceId}`. Required with `otlp`.
         *
         * @example
         * tracing: { source: { otlp: { url: "http://localhost:16686/api/v3/traces/{traceId}" } } }
         *
         * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
         */
        url: string;
        /**
         * Headers sent with every request. The resolved config is written to the project's cache folder, so give a credential
         * that can only read. Default: none.
         *
         * @example
         * tracing: { source: { otlp: { url: "https://traces.example/{traceId}", headers: { "x-team": "orders" } } } }
         *
         * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
         */
        headers?: Record<string, string> | undefined;
      };
    }
  | {
      /**
       * A package, or a file of the project, whose default export builds a trace source. Default: unset; give this or `otlp`.
       *
       * @example
       * tracing: { source: { use: "./traces/backend.ts" } }
       *
       * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
       */
      use: string;
      /**
       * Passed to that export. Default: none.
       *
       * @example
       * tracing: { source: { use: "./traces/backend.ts", options: { api: "https://traces.example/api" } } }
       *
       * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
       */
      options?: unknown;
    };

/** The `tracing` block. */
export interface TracingInput {
  /**
   * Send a W3C `traceparent` header on every request the `@autometa/http` client makes, one trace for each attempt of a
   * scenario, so your services' traces can be found from the run. Default: `false`, and `true` when `export` is on. A client's own `tracing: false` wins
   * over it, and `tracing: true` turns it on for that client alone.
   *
   * @example
   * tracing: { propagate: true }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
   */
  propagate?: boolean | undefined;
  /**
   * The share of attempts whose `traceparent` asks your services to keep the trace (its sampled flag), from 0 to 1.
   * Default: `1`, every attempt, which under load is as much tracing as your services have traffic.
   *
   * @example
   * tracing: { propagate: true, sample: 0.1 }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
   */
  sample?: number | undefined;
  /**
   * Also send a W3C `baggage` header naming the run and the scenario, for your services to copy onto their spans and
   * logs. It leaves your test process, so it is sent only when asked. Default: `false`.
   *
   * @example
   * tracing: { propagate: true, baggage: true }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
   */
  baggage?: boolean | undefined;
  /**
   * Send the run's own spans (scenarios, steps, hooks and requests) to your tracing backend over OTLP/HTTP, live, so
   * your services' spans nest under the request and the step that caused them. `true` takes the standard
   * `OTEL_EXPORTER_OTLP_*` variables, else `http://localhost:4318`. Turns `propagate` on unless that says `false`.
   * Default: `false`.
   *
   * @example
   * tracing: { export: true }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
   */
  export?: boolean | TracingExportInput | undefined;
  /**
   * Where your tracing backend shows a trace: an `http` or `https` URL holding `{traceId}`. Autometa Report links each
   * exchange and scenario to it. Default: unset, so the report shows the trace ids without a link.
   *
   * @example
   * tracing: { propagate: true, link: "https://traces.example/trace/{traceId}" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
   */
  link?: string | undefined;
  /**
   * Where `autometa traces fetch`, of `@autometa/traces-fetch`, reads your services' traces from after a run, to keep
   * them with its report. A run does not read it. Default: unset.
   *
   * @example
   * tracing: { propagate: true, source: { otlp: { url: "http://localhost:16686/api/v3/traces/{traceId}" } } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
   */
  source?: TracingSourceInput | undefined;
  /**
   * Span attribute names `autometa traces fetch` keeps beside its built-in ones. Default: none.
   *
   * @example
   * tracing: { attributes: ["app.tenant.tier"] }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
   */
  attributes?: string[] | undefined;
  /**
   * Whether `autometa traces fetch` also keeps each trace's warning and error log lines, when the source has them.
   * A log line is free text, masked by your rules only, so it is kept only when asked. Default: `false`.
   *
   * @example
   * tracing: { logs: true }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
   */
  logs?: boolean | undefined;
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
   * Distributed tracing: the headers the HTTP client adds so a run's requests can be followed into your services.
   * Default: unset, so no header is added.
   *
   * @example
   * tracing: { propagate: true, link: "https://traces.example/trace/{traceId}" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#tracing-keys
   */
  tracing?: TracingInput | undefined;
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
}
