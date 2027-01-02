import { z } from "zod";

import { EnvironmentSelector } from "./environment-selector";
import type { ExecutorConfigInput, PartialExecutorConfigInput } from "./input-types";
import {
	ExecutorConfigSchema,
	PartialExecutorConfigSchema,
	PerfSchema,
	PartialRootSchema,
	ModulesConfigSchema,
} from "./schema";
import type {
	BuilderConfig,
	BuilderHooks,
	BuildHook,
	BuildHookContext,
	ModuleFormat,
	SourceMapSetting,
} from "./builder-types";

export type {
	ExecutorConfigInput,
	PartialExecutorConfigInput,
	TestInput,
	RootsInput,
	PartialRootsInput,
	ModulesInput,
	ReportingInput,
	OpenApiInput,
	EnvInput,
	PerfInput,
} from "./input-types";
/**
 * The settings of one run, validated and with the environment merged in: the keys of `default`, with `roots` always
 * present.
 */
export type ExecutorConfig = z.output<typeof ExecutorConfigSchema> & {
	/** The load the environment declares (`environments.<name>.perf`): only an environment has one, never `default`. */
	readonly perf?: PerfConfig;
};
/** An environment's `perf` block, validated: what `autometa perf` loads (design performance-mode, D-201). */
export type PerfConfig = z.output<typeof PerfSchema>;
export type PartialExecutorConfig = z.infer<typeof PartialExecutorConfigSchema>;
export type PartialRootsConfig = z.infer<typeof PartialRootSchema>;
export type ModulesConfig = z.infer<typeof ModulesConfigSchema>;

export type TimeoutSetting = ExecutorConfig["test"] extends infer Test
	? Test extends { timeout?: infer Timeout }
		? NonNullable<Timeout>
		: never
	: never;

export type TestConfig = NonNullable<ExecutorConfig["test"]>;
export type RootsConfig = ExecutorConfig["roots"];
export type LoggingConfig = ExecutorConfig["logging"];
export type ReporterConfig = ExecutorConfig["reporting"];
export type EnvConfig = NonNullable<ExecutorConfig["env"]>;
export type OpenApiConfig = NonNullable<ExecutorConfig["openapi"]>;
export type OpenApiSpecConfig = NonNullable<OpenApiConfig["specs"]>[string];

/** What `defineConfig` takes: the `default` block, the environments (profiles) that override it, and how one is picked. */
export interface ConfigDefinitionInput {
	/**
	 * The settings every run starts from, and the fallback for each environment. Required. Its keys are listed in the
	 * configuration reference.
	 *
	 * @example
	 * default: { roots: { features: ["features"], steps: ["src/suite.ts"] }, test: { timeout: "30s" } }
	 *
	 * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#definition-keys
	 */
	default: ExecutorConfigInput;
	/**
	 * Environments (profiles) by name: each block overrides the default's keys when that environment is selected. A key it
	 * leaves out keeps the default's; lists add to the default's (`reporting.redact`, `reporting.mask`) or replace them, as
	 * each key says, and `modules` and `events` are replaced whole. Default: none, so only `default` exists.
	 *
	 * @example
	 * environments: { ci: { test: { retries: 2, timeout: "60s" } } }
	 *
	 * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#definition-keys
	 */
	environments?: Record<string, PartialExecutorConfigInput | undefined>;
	/**
	 * Picks the environment when none is named, by the detectors it adds to the selector (`byLiteral`,
	 * `byEnvironmentVariable`, `byFactory`), tried in the order they are added; `defaultTo` names the fallback. `-e` and
	 * `AUTOMETA_ENVIRONMENT` win over it. Default: unset, so the environment is `"default"`.
	 *
	 * @example
	 * environment: (selector) => selector.byEnvironmentVariable("AUTOMETA_ENV")
	 *
	 * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#definition-keys
	 */
	environment?: (selector: EnvironmentSelector) => void;
}

export interface ConfigDefinition {
	default: ExecutorConfig;
	environments: Record<string, PartialExecutorConfig>;
	selector: EnvironmentSelector;
}

/**
 * What one run selects from the config: the argument of `Config.resolve`. Every option is optional.
 */
export interface ResolveOptions {
	/**
	 * The environment (profile) to use. Default: unset, so `AUTOMETA_ENVIRONMENT` decides, then the config's
	 * `environment(selector)`, then `"default"`.
	 *
	 * @example
	 * config.resolve({ environment: "ci" });
	 *
	 * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#resolving-a-config
	 */
	environment?: string;
	/**
	 * The modules to run, as `autometa run -m` takes them. Default: unset, so every module is selected.
	 *
	 * A selector is `<group>/<modulePath>` or `<group>:<modulePath>` (exact, and as deep as the module), or a
	 * `<modulePath>` alone such as `orders/cancellations`, which must match one module only. It narrows the roots that
	 * `modules.relativeRoots` adds.
	 *
	 * @example
	 * config.resolve({ modules: ["shop/orders"] });
	 *
	 * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#resolving-a-config
	 */
	modules?: readonly string[];
	/**
	 * The module groups to run, by their names in `modules.groups`, as `autometa run -g` takes them. Default: unset,
	 * so every group is selected.
	 *
	 * @example
	 * config.resolve({ groups: ["shop"] });
	 *
	 * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#resolving-a-config
	 */
	groups?: readonly string[];
	/**
	 * The absolute path of the folder that holds the config, which `modules.discover` is read from. Default: unset,
	 * which a config that uses `discover` refuses (`AM1025`). The CLI and the runner adapters pass it.
	 *
	 * @example
	 * config.resolve({ baseDir: "/work/cafe" });
	 *
	 * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#resolving-a-config
	 */
	baseDir?: string;
	/**
	 * A tag expression that replaces `test.tagFilter` for this run. Default: unset, so `AUTOMETA_TAGS`, then
	 * `CUCUMBER_FILTER_TAGS`, then `test.tagFilter` apply.
	 *
	 * @example
	 * config.resolve({ tags: `@smoke` });
	 *
	 * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#resolving-a-config
	 */
	tags?: string;
	/**
	 * Whether to leave `test.exclude` out, as `autometa run --no-exclude` does. Default: unset, so
	 * `AUTOMETA_NO_EXCLUDE` (`1` or `true`) decides, and without either the exclusion stays.
	 *
	 * @example
	 * config.resolve({ noExclude: true });
	 *
	 * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#resolving-a-config
	 */
	noExclude?: boolean;
	/**
	 * The variables read for `AUTOMETA_ENVIRONMENT`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` and
	 * `AUTOMETA_NO_EXCLUDE`. Default: `process.env`. A caller that resolves for another process passes that process's
	 * variables. The detectors of `environment(selector)` still read `process.env`.
	 *
	 * @example
	 * config.resolve({ env: { AUTOMETA_ENVIRONMENT: "ci" } });
	 *
	 * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#resolving-a-config
	 */
	env?: NodeJS.ProcessEnv;
}

/**
 * What `Config.resolve` returns: the environment it picked and that environment's settings.
 */
export interface ResolvedConfig {
	/** The name of the environment that applied; `"default"` when none did. */
	environment: string;
	/** The settings of the run, frozen. */
	config: ExecutorConfig;
	/**
	 * The modules (`shop/till`) that only `modules.discover` declares and whose folder has no `node.*` file: each runs on
	 * its parent's node with no warning. Absent without `discover`.
	 */
	implicitModules?: readonly string[];
}

export type {
	BuilderConfig,
	BuilderHooks,
	BuildHook,
	BuildHookContext,
	ModuleFormat,
	SourceMapSetting,
};
