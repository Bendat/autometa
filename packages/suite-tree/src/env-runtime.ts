// What the tree does with env at run time: resolve a node's variables once per process, hand a step its typed `env`,
// redact secrets, and decide whether a scenario's `requires` is met.
import { reportThrown, tryGetStepScope } from "@autometa/executor";
import {
  envProblem,
  type EnvError,
  evaluateRequirement,
  isRequirement,
  loadEnvPool,
  redact,
  redactBytes,
  redactError,
  registerSecrets,
  resolveNodeEnv,
  type EnvPool,
  type Requirement,
  type ResolvedNodeEnv,
} from "@autometa/env";

import { requirementSetUnknown, requirementUnmet, type SuiteTreeError } from "./errors";
import { getRegistry, type EnvContext, type NodeMeta } from "./registry";

/** One process's resolution under one context: the layers, read once, and each node's variables as they are asked for. */
interface Resolution {
  readonly pool: EnvPool;
  readonly nodes: WeakMap<NodeMeta, ResolvedNodeEnv>;
  readonly objects: WeakMap<NodeMeta, Readonly<Record<string, unknown>>>;
}

const resolutions = new WeakMap<EnvContext, Resolution>();
let fallbackContext: EnvContext | undefined;

/** The context a project installed, or one made from the working folder and `AUTOMETA_ENVIRONMENT`. */
const contextOf = (): EnvContext => {
  const installed = getRegistry().envContext;
  if (installed !== undefined) {
    return installed;
  }
  const named = process.env["AUTOMETA_ENVIRONMENT"]?.trim();
  fallbackContext ??= { root: process.cwd(), environment: named || "default", requirements: {}, onMissing: "skip" };
  return fallbackContext;
};

const resolutionOf = (context: EnvContext): Resolution => {
  let resolution = resolutions.get(context);
  if (resolution === undefined) {
    resolution = {
      pool: loadEnvPool({ root: context.root, environment: context.environment }),
      nodes: new WeakMap(),
      objects: new WeakMap(),
    };
    resolutions.set(context, resolution);
    // A profile name that cannot name a file reads no `.env.<profile>`: say so once, since nothing else will.
    for (const notice of resolution.pool.notices.filter((text) => text.startsWith("The profile name"))) {
      process.emitWarning(notice, { type: "AutometaEnvWarning" });
    }
  }
  return resolution;
};

/** A node's variables, parsed. Its secrets join the redactor the first time it is read. */
const resolvedOf = (meta: NodeMeta): { readonly resolved: ResolvedNodeEnv; readonly resolution: Resolution } => {
  const resolution = resolutionOf(contextOf());
  let resolved = resolution.nodes.get(meta);
  if (resolved === undefined) {
    resolved = resolveNodeEnv(meta.env, resolution.pool);
    resolution.nodes.set(meta, resolved);
    registerSecrets(resolved.secrets);
  }
  return { resolved, resolution };
};

/** The AM2524 a node's resolution comes to, naming every missing key and every bad value at once, or `undefined` when it is complete. */
const unresolved = (path: string, resolved: ResolvedNodeEnv, pool: EnvPool): EnvError | undefined =>
  resolved.missing.length > 0 || resolved.invalid.length > 0 ? envProblem(path, resolved, pool) : undefined;

/**
 * The `env` of a node's world: a frozen object of its parsed variables. A secret's property is not enumerable, so
 * spreading or printing `env` shows everything but the secrets, and reading it by name still works. Throws AM2524, naming
 * every missing key and every bad value of the node at once.
 */
export const envOf = (meta: NodeMeta): Readonly<Record<string, unknown>> => {
  const { resolved, resolution } = resolvedOf(meta);
  const problem = unresolved(meta.path, resolved, resolution.pool);
  if (problem !== undefined) {
    throw problem;
  }
  let object = resolution.objects.get(meta);
  if (object === undefined) {
    const made: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(resolved.values)) {
      Object.defineProperty(made, key, { value, enumerable: !resolved.secretKeys.includes(key), configurable: false, writable: false });
    }
    object = Object.freeze(made);
    resolution.objects.set(meta, object);
  }
  return object;
};

/** What a node needs of `envOutcome`: the part of {@link NodeMeta} it reads. */
type OutcomeNode = Pick<NodeMeta, "path" | "env" | "own">;

/** What a run does with the features of a node (D-118): run them, skip them with a reason, or fail them with an error. */
export type EnvOutcome =
  | { readonly status: "ok"; readonly resolved: ResolvedNodeEnv }
  | { readonly status: "skipped"; readonly node: string; readonly unmet: string; readonly reason: string }
  | { readonly status: "failed"; readonly code: "AM2525"; readonly node: string; readonly unmet: string; readonly error: SuiteTreeError }
  | { readonly status: "failed"; readonly code: "AM2524"; readonly node: string; readonly resolved: ResolvedNodeEnv; readonly error: EnvError };

/** What `envOutcome` reads of the environment: the layers, the profile, the config's named sets and its `onMissing`. */
export interface EnvOutcomeInput {
  readonly pool: EnvPool;
  readonly environment: string;
  readonly requirements: Readonly<Record<string, unknown>>;
  readonly onMissing: "skip" | "fail";
}

/** The requirement a node's `requires` stands for, or an AM2523 when it names a set the config does not define. */
const requirementOf = (meta: OutcomeNode, requirements: Readonly<Record<string, unknown>>): Requirement | undefined => {
  const requires = meta.own.requires;
  if (requires === undefined) {
    return undefined;
  }
  if (typeof requires !== "string") {
    return requires.length === 0 ? undefined : { allOf: requires };
  }
  const named = Object.prototype.hasOwnProperty.call(requirements, requires) ? requirements[requires] : undefined;
  if (!isRequirement(named)) {
    throw requirementSetUnknown(meta.path, requires, Object.keys(requirements));
  }
  return named;
};

/**
 * What a run does with the features of the last node of `chain` (D-31, D-118): run them, skip them or fail them. The
 * chain's `requires` are read first, from the root down, and then the env of the last node, so a key that is both
 * required and named in `requires` skips a scenario instead of failing it. A `requires` that is not met skips under
 * `onMissing: "skip"` and fails with AM2525 under `"fail"`; a node whose requirements are met but whose env has a missing
 * key or a bad value fails with AM2524. Throws only AM2523, for a `requires` that names a set the config does not define.
 *
 * It reads no registry and keeps no state, so it can be given nodes that another copy of this package declared. The
 * run and `autometa env check` both ask it, and so cannot disagree. `resolve` is how a node's variables are read from
 * the pool; a caller that asks about many nodes gives its own, to keep what it has read.
 *
 * @internal Not API: reached through `@autometa/suite-tree/internal`.
 */
export const envOutcome = (
  chain: readonly OutcomeNode[],
  input: EnvOutcomeInput,
  resolve: (meta: OutcomeNode) => ResolvedNodeEnv = (meta) => resolveNodeEnv(meta.env, input.pool)
): EnvOutcome => {
  const last = chain[chain.length - 1];
  if (last === undefined) {
    throw new RangeError("envOutcome needs a chain of at least one node");
  }
  for (const meta of chain) {
    const requirement = requirementOf(meta, input.requirements);
    if (requirement === undefined) {
      continue;
    }
    const resolved = resolve(meta);
    // A key the node's env does not declare (a named set may list one) is looked up in the files and the process.
    const has = (key: string): boolean => key in resolved.values || resolved.invalid.some((problem) => problem.key === key) || input.pool.get(key) !== undefined;
    const outcome = evaluateRequirement(requirement, has);
    if (!outcome.met) {
      const unmet = `requires env ${outcome.description}, which the profile "${input.environment}" does not set`;
      if (input.onMissing === "fail") {
        return { status: "failed", code: "AM2525", node: meta.path, unmet, error: requirementUnmet(meta.path, unmet) };
      }
      return { status: "skipped", node: meta.path, unmet, reason: `"${meta.path}" ${unmet}` };
    }
  }
  const resolved = resolve(last);
  const problem = unresolved(last.path, resolved, input.pool);
  return problem === undefined ? { status: "ok", resolved } : { status: "failed", code: "AM2524", node: last.path, resolved, error: problem };
};

/** {@link envOutcome} for a chain of this process's nodes, under the installed context, with each node read once. */
export const outcomeOf = (chain: readonly NodeMeta[]): EnvOutcome => {
  const context = contextOf();
  return envOutcome(
    chain,
    { pool: resolutionOf(context).pool, environment: context.environment, requirements: context.requirements, onMissing: context.onMissing },
    (meta) => resolvedOf(meta as NodeMeta).resolved
  );
};

/**
 * Whether a feature may run: what its node and the nodes above it `require` of the environment (D-31), in the
 * profile that is running. Returns the reason to skip, `undefined` to run, or throws when the profile says `fail`.
 * A node's own env is not judged here: a hook is gated by this, and a feature's first scenario reports the env.
 */
export const skipReason = (chain: readonly NodeMeta[]): string | undefined => {
  if (!chain.some((meta) => meta.own.requires !== undefined)) {
    return undefined;
  }
  const outcome = outcomeOf(chain);
  if (outcome.status === "skipped") {
    return outcome.reason;
  }
  if (outcome.status === "failed" && outcome.code === "AM2525") {
    throw outcome.error;
  }
  return undefined;
};

/**
 * The one rule for an error that leaves a step, a hook or a cleanup: {@link redactError}, from `@autometa/env`. It masks
 * every registered secret in whatever was thrown (message, stack, `cause`, an aggregate's entries, the fields of an
 * assertion), keeps the error's class, name and code, and does not throw. The executor applies it at two doors, and every
 * error leaves through one of them: {@link redacting}, around what the tree runs (a step, a hook, a cleanup, a fixture's
 * teardown, a process hook, the requirements check), and the error mapper `redacting` gives the step's or hook's scope, for
 * what that scope's finalizers make after the run has returned (the aggregate of `ensure.soft` in a hard node, `AM5001`).
 *
 * It masks a copy, so the error that was thrown is left as it was thrown: the hooks that run after a step are told that
 * value (`step.error`, `scenario.error`), unmasked and in process, and the executor is told where to find it
 * ({@link reportThrown}). What leaves the step for a report, the console or a message is the masked copy.
 */
export const redactOutcome = (error: unknown): unknown => {
  const masked = redactError(error, { copy: true });
  reportThrown(error, masked);
  return masked;
};

/** The step and hook scopes that already hand their error to the redactor: one that runs several things asks once. */
const mapped = new WeakSet<object>();

/**
 * Runs `run`, and masks secrets in the error it throws or the promise it returns rejects with ({@link redactOutcome}).
 * Inside a step's or a hook's scope, what the scope ends with is masked as well: an assertion that `run` did not await is
 * only reported there, after `run` has returned. So every scope that runs something of the tree's runs it through here.
 */
export const redacting = <T>(run: () => T): T => {
  const scope = tryGetStepScope();
  if (scope !== undefined && !mapped.has(scope)) {
    mapped.add(scope);
    scope.mapStepError(redactOutcome);
  }
  try {
    const out = run();
    return typeof (out as { then?: unknown } | null)?.then === "function"
      ? ((out as unknown as Promise<unknown>).then(undefined, (error: unknown) => {
          throw redactOutcome(error);
        }) as T)
      : out;
  } catch (error) {
    throw redactOutcome(error);
  }
};

export { redact, redactBytes };
