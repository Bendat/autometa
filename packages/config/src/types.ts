import { z } from "zod";

import { EnvironmentSelector } from "./environment-selector";
import type { ExecutorConfigInput, PartialExecutorConfigInput } from "./input-types";
import {
	ExecutorConfigSchema,
	PartialExecutorConfigSchema,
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
} from "./input-types";
export type ExecutorConfig = z.output<typeof ExecutorConfigSchema>;
export type PartialExecutorConfig = z.infer<typeof PartialExecutorConfigSchema>;
export type PartialRootsConfig = z.infer<typeof PartialRootSchema>;
export type ModulesConfig = z.infer<typeof ModulesConfigSchema>;

export type TimeoutSetting = ExecutorConfig["test"] extends infer Test
	? Test extends { timeout?: infer Timeout }
		? NonNullable<Timeout>
		: never
	: never;

export type TestConfig = NonNullable<ExecutorConfig["test"]>;
export type ShimConfig = NonNullable<ExecutorConfig["shim"]>;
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
	 * each key says. Default: none, so only `default` exists.
	 *
	 * @example
	 * environments: { ci: { test: { retries: 2, timeout: "60s" } } }
	 *
	 * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#definition-keys
	 */
	environments?: Record<string, PartialExecutorConfigInput | undefined>;
	/**
	 * Picks the environment when none is named, by the detectors it adds to the selector, tried in order (`byLiteral`,
	 * `byEnvironmentVariable`, `byFactory`, then `defaultTo`). `-e` and `AUTOMETA_ENVIRONMENT` win over it. Default: unset, so
	 * the environment is `"default"`.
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

export interface ResolveOptions {
	/**
	 * Environment (profile) name. Wins over the `AUTOMETA_ENVIRONMENT` variable, which in turn
	 * wins over the config's own `environment(selector)` detectors.
	 */
	environment?: string;
	/**
	 * Module selectors. Accepted forms:
	 * - "<group>/<modulePath>" (exact; supports deep paths)
	 * - "<group>:<modulePath>" (exact; supports deep paths via ":" segments)
	 * - "<modulePath>" (suffix/path match, must be unambiguous; can be combined with group filters)
	 *   - Examples: "orders", "orders/cancellations", "orders:cancellations"
	 */
	modules?: readonly string[];
	/**
	 * Optional module-group filters.
	 * Groups are configured in config.modules.groups via their keys (friendly names).
	 */
	groups?: readonly string[];
	/**
	 * The folder that holds the config, absolute. `modules.discover` is read relative to it, so a config that
	 * uses `discover` cannot be resolved without it (AM1025). The CLI and the runner adapters pass it.
	 */
	baseDir?: string;
	/**
	 * Tag expression that overrides `test.tagFilter`.
	 * When omitted, the `AUTOMETA_TAGS` then `CUCUMBER_FILTER_TAGS` environment
	 * variables are consulted before falling back to the configured `test.tagFilter`.
	 */
	tags?: string;
	/**
	 * Leave `test.exclude` out of the resolved config, as `autometa run --no-exclude` does. When omitted,
	 * `AUTOMETA_NO_EXCLUDE` (`1` or `true`) decides; without either the exclusion stays.
	 */
	noExclude?: boolean;
	/**
	 * The environment variables `resolve` reads (`AUTOMETA_ENVIRONMENT`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`,
	 * `AUTOMETA_NO_EXCLUDE`) when the matching option is not given. Defaults to `process.env`. A caller that
	 * resolves for a process other than its own passes that process's variables here, so the current one's
	 * never leak in.
	 */
	env?: NodeJS.ProcessEnv;
}

export interface ResolvedConfig {
	environment: string;
	config: ExecutorConfig;
}

export type {
	BuilderConfig,
	BuilderHooks,
	BuildHook,
	BuildHookContext,
	ModuleFormat,
	SourceMapSetting,
};
