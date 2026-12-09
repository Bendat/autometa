// What the tree does with env at run time: resolve a node's variables once per process, hand a step its typed `env`,
// redact secrets, and decide whether a scenario's `requires` is met.
import { reportThrown } from "@autometa/executor";
import {
  envProblem,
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

import { requirementSetUnknown, requirementUnmet } from "./errors";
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

/**
 * The `env` of a node's world: a frozen object of its parsed variables. A secret's property is not enumerable, so
 * spreading or printing `env` shows everything but the secrets, and reading it by name still works. Throws AM2524, naming
 * every missing key and every bad value of the node at once.
 */
export const envOf = (meta: NodeMeta): Readonly<Record<string, unknown>> => {
  const { resolved, resolution } = resolvedOf(meta);
  if (resolved.missing.length > 0 || resolved.invalid.length > 0) {
    throw envProblem(meta.path, resolved, resolution.pool);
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

/** The requirement a node's `requires` stands for, or an AM2523 when it names a set the config does not define. */
const requirementOf = (meta: NodeMeta, context: EnvContext): Requirement | undefined => {
  const requires = meta.own.requires;
  if (requires === undefined) {
    return undefined;
  }
  if (typeof requires !== "string") {
    return requires.length === 0 ? undefined : { allOf: requires };
  }
  const named = Object.prototype.hasOwnProperty.call(context.requirements, requires) ? context.requirements[requires] : undefined;
  if (!isRequirement(named)) {
    throw requirementSetUnknown(meta.path, requires, Object.keys(context.requirements));
  }
  return named;
};

/**
 * Whether a feature may run: what its node and the nodes above it `require` of the environment (D-31), in the
 * profile that is running. Returns the reason to skip, `undefined` to run, or throws when the profile says `fail`.
 * Requirements are checked before the node's own env is validated, so a key that is both required and named in
 * `requires` skips a scenario instead of failing it.
 */
export const skipReason = (chain: readonly NodeMeta[]): string | undefined => {
  const context = contextOf();
  for (const meta of chain) {
    const requirement = requirementOf(meta, context);
    if (requirement === undefined) {
      continue;
    }
    const { resolved } = resolvedOf(meta);
    // A key the node's env does not declare (a named set may list one) is looked up in the files and the process.
    const { pool } = resolutionOf(context);
    const has = (key: string): boolean => key in resolved.values || resolved.invalid.some((problem) => problem.key === key) || pool.get(key) !== undefined;
    const outcome = evaluateRequirement(requirement, has);
    if (!outcome.met) {
      const reason = `requires env ${outcome.description}, which the profile "${context.environment}" does not set`;
      if (context.onMissing === "fail") {
        throw requirementUnmet(meta.path, reason);
      }
      return `"${meta.path}" ${reason}`;
    }
  }
  return undefined;
};

/**
 * The one rule for an error that leaves a step, a hook or a cleanup: {@link redactError}, from `@autometa/env`. It masks
 * every registered secret in whatever was thrown (message, stack, `cause`, an aggregate's entries, the fields of an
 * assertion), keeps the error's class, name and code, and does not throw. The executor applies it at two doors, and every
 * error leaves through one of them: {@link redacting}, around what the tree runs (a step, a hook, a cleanup, a process
 * hook, the requirements check), and the step scope's error mapper, around what a step's finalizers make after the handler
 * has returned (the aggregate of `ensure.soft` in a hard node, `AM5001`).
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

/** Runs `run`, and masks secrets in the error it throws or the promise it returns rejects with ({@link redactOutcome}). */
export const redacting = <T>(run: () => T): T => {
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
