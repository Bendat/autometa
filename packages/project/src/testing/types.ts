import type { NodeOrigin } from "../pure";

/** The kit's groups of cases (design 6.3). */
export type ConformanceGroup = "resolution" | "scope" | "hooks" | "behaviour";

/** A host the kit runs projects through. */
export type HostName = "vitest" | "jest" | "playwright" | "standalone";

/**
 * One scenario's expected outcome. `file` is the feature's uri, relative to the project root. A feature
 * that fails before any scenario is registered is one failed scenario whose `title` is its uri. `skipped` is
 * a scenario that ended pending (a step called `skip(reason)`) or whose node's `requires` was not met.
 */
export interface ExpectedScenario {
  readonly file: string;
  readonly title: string;
  readonly status: "passed" | "failed" | "skipped";
  /**
   * Hosts that show this scenario differently, with what they show. A scenario that a quarantine entry holds is one:
   * Vitest and Playwright show it skipped, Jest shows it passed, and the standalone run, which reports the scenario as
   * Cucumber Messages does, shows its failed step. Every other host shows `status`.
   */
  readonly byHost?: Readonly<Partial<Record<HostName, "passed" | "failed" | "skipped">>>;
}

/** What `planProject` must say about a project loaded with definitions. */
export interface ExpectedPlan {
  /**
   * The steps that do not bind, by feature uri, as `status: step as written`
   * (`out-of-scope: Given an api admin signs in`), sorted. A feature not listed has none.
   */
  readonly unresolved?: Readonly<Record<string, readonly string[]>>;
  /** The expressions of the definitions no scenario uses, sorted. Defaults to none. */
  readonly unused?: readonly string[];
  /** The codes the plan's diagnostics must hold, sorted. AM2109 (unused) is not counted. Defaults to none. */
  readonly diagnostics?: readonly string[];
}

/** What `resolveProject` must say about a project (adapter-free, checked by hand once). */
export interface ExpectedModel {
  /** The node and the rule that placed each feature. */
  readonly features: Readonly<Record<string, { readonly node: string; readonly origin: NodeOrigin }>>;
  /**
   * The expression of each step a node can use, most specific first. Needs the project loaded with
   * definitions, so a static load skips it.
   */
  readonly visible?: Readonly<Record<string, readonly string[]>>;
  /** The codes `diagnostics` must hold, sorted. Defaults to none. */
  readonly diagnostics?: readonly string[];
  /**
   * Codes a load with definitions adds to `diagnostics`: they need the suite tree the step files declare, which
   * a static load does not read (a group the tree gives no node, `AM2532`).
   */
  readonly definitionsDiagnostics?: readonly string[];
  /** The profile the project resolves under. */
  readonly profile?: string;
  /** What the plan must say, checked on the load with definitions. Defaults to a plan with nothing unresolved. */
  readonly plan?: ExpectedPlan;
}

/**
 * A small project that isolates one behaviour, with the expected outcome stored beside it. The
 * files are host-neutral (config, features, steps); a host adds its own runner config.
 *
 * Step handlers call `trace("label")` from `support/trace.ts`, which appends the label to the file
 * named by `AUTOMETA_KIT_TRACE`. The labels that ran, as a sorted list, say which definition won
 * where two could match.
 */
export interface ConformanceProject {
  /** `group/case`, for example `scope/scoped-groups`. */
  readonly name: string;
  readonly group: ConformanceGroup;
  readonly summary: string;
  /**
   * Set on a project that can come out differently on another operating system, with the reason in one line.
   * `AUTOMETA_CONFORMANCE=platform` limits a host differential to these projects (see `selectConformanceProjects`).
   */
  readonly platformDelta?: string;
  /** Files by project-relative path with forward slashes. */
  readonly files: Readonly<Record<string, string>>;
  /** Environment variables to run with, such as `AUTOMETA_ENVIRONMENT`. */
  readonly env?: Readonly<Record<string, string>>;
  /**
   * A folder of the project, with forward slashes, that a host's command runs from instead of the project's root. The
   * config, the features and the step files are still the project's: only the working folder of the process differs, so a
   * project that reads a file through `fromProject` shows that the root does not depend on where the command was typed.
   */
  readonly cwd?: string;
  readonly expect: {
    readonly model: ExpectedModel;
    /** What the host must report for each scenario, sorted by file then title. */
    readonly scenarios: readonly ExpectedScenario[];
    /** The labels the handlers must trace, sorted, repeats kept. */
    readonly trace: readonly string[];
    /**
     * Compare the trace in the order it was written instead of sorted. Set it only on a project with
     * one feature, where nothing runs in parallel, so the order is the host's own.
     */
    readonly ordered?: boolean;
  };
  /**
   * Hosts known to disagree with `expect`, with the reason. A known failure is shown as such in the
   * parity table and does not fail CI; an unexpected pass of a known case does, so the entry is
   * removed when the phase that fixes it lands.
   */
  readonly known?: Readonly<Partial<Record<HostName, string>>>;
}

/** What a host reported after running a project. */
export interface HostRun {
  readonly scenarios: readonly ExpectedScenario[];
  /** Every label the handlers traced, in any order. */
  readonly trace: readonly string[];
}

/** One cell of the parity table. */
export interface ParityCell {
  readonly project: string;
  readonly host: HostName;
  /** How the host was driven: with a manifest, without one, or through the legacy path. */
  readonly mode: string;
  readonly outcome: "pass" | "fail" | "known" | "n/a";
  /** The problems found, or the known reason. */
  readonly detail?: readonly string[];
}
