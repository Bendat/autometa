import { resolveSkipTag } from "@autometa/config";
import { EMPTY_ENV, loadEnvPool, redact, redactError, registerSecrets, resolveNodeEnv, type EnvPool, type ResolvedNodeEnv } from "@autometa/env";
import { createTagMatcher, type LoadedProject, type ProjectModel } from "@autometa/project";
import { envOutcome, type EnvOutcome } from "@autometa/suite-tree/internal";

import type { EnvCheckNode } from "./report";

/*
 * What a run does with each node a selected scenario runs on. `autometa env check` and `autometa run`'s preflight both
 * ask it, so this module imports nothing from the commands: the preflight is imported by `verify`, which `env check` imports.
 */

/** The node a chain of config nodes ends at, as far as the tree's metadata goes: what an outcome reads of it. */
type OutcomeChain = Parameters<typeof envOutcome>[0];
type OutcomeNode = OutcomeChain[number];

/** A tree node, as far as this reads it: the same structural shape `@autometa/project` collects from the registry. */
export interface TreeNodeLike {
  readonly path: string;
  readonly env?: unknown;
  readonly own: { readonly requires?: string | readonly string[] | undefined };
}

/** What `envOutcome` reads of one node. A suite tree old enough not to say what a node's env is declares none. */
const outcomeNode = (meta: TreeNodeLike): OutcomeNode =>
  ({ path: meta.path, env: meta.env ?? EMPTY_ENV, own: { requires: meta.own.requires } }) as unknown as OutcomeNode;

/**
 * The nodes that a feature on config node `id` runs under: the root, then each node on the way down that the tree
 * declares. A config node with no tree node (a folder the config names and no file declared) is its nearest ancestor that has
 * one, as `finishTreeEntry` builds a feature's chain.
 */
const chainOf = (nodes: ReadonlyMap<string, TreeNodeLike>, id: string): TreeNodeLike[] =>
  [...new Set(["root", ...id.split("/").map((_, position, parts) => parts.slice(0, position + 1).join("/"))])].flatMap((path) => {
    const meta = nodes.get(path);
    return meta === undefined ? [] : [meta];
  });

/** Whether `test.skipTag` matches these tags, so the run reports the scenario skipped and never reads its node's env. */
type Skips = (tags: readonly string[]) => boolean;

/**
 * Whether the run skips every row it would take from this scenario. An outline with tagged Examples blocks is skipped
 * whole only when every block the selection keeps is: the model has no row count per block, so one that is skipped in
 * part counts all its selected rows.
 */
const skippedWhole = (scenario: ProjectModel["features"][number]["scenarios"][number], skips: Skips): boolean => {
  const blocks = scenario.exampleTags;
  if (blocks === undefined) {
    return skips(scenario.tags);
  }
  const kept = scenario.keptBlocks ?? blocks.map((_, block) => block);
  return kept.every((block) => skips([...scenario.tags, ...(blocks[block] ?? [])]));
};

/** Scenarios a feature runs under the tags, an outline counting one per kept Examples row (what the run reports): an outline with no rows runs nothing. */
const scenariosOf = (feature: ProjectModel["features"][number], skips: Skips): number =>
  feature.scenarios.reduce(
    (total, scenario) =>
      scenario.selected && !skippedWhole(scenario, skips)
        ? total + (scenario.kind === "outline" ? (scenario.selectedExamples ?? scenario.examples ?? 1) : 1)
        : total,
    0
  );

/** The selected scenarios of the model, by the node whose env they run under (the id of the last node of the chain). */
const scenariosByNode = (
  model: ProjectModel,
  nodes: ReadonlyMap<string, TreeNodeLike> | undefined,
  skips: Skips
): ReadonlyMap<string, { readonly chain: readonly TreeNodeLike[]; readonly scenarios: number }> => {
  const found = new Map<string, { chain: readonly TreeNodeLike[]; scenarios: number }>();
  for (const feature of model.features) {
    const scenarios = feature.selected ? scenariosOf(feature, skips) : 0;
    if (scenarios === 0) {
      continue;
    }
    const chain = nodes === undefined ? [] : chainOf(nodes, feature.node);
    const id = chain[chain.length - 1]?.path ?? feature.node;
    const held = found.get(id);
    if (held === undefined) {
      found.set(id, { chain, scenarios });
    } else {
      held.scenarios += scenarios;
    }
  }
  return found;
};

/** An unexpected error from reading one node's env (a `.narrow()` guard that throws, say), with the node it came from and the error as `cause`. */
export class NodeEnvError extends Error {
  readonly node: string;
  readonly cause: unknown;

  constructor(node: string, cause: unknown) {
    super(`reading the env of "${node}" threw: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "NodeEnvError";
    this.node = node;
    this.cause = cause;
  }
}

/** What the checker asks the environment: the layers read once, the profile, the config's named sets and its `onMissing`. */
export interface EnvCheckInput {
  readonly pool: EnvPool;
  readonly environment: string;
  readonly requirements: Readonly<Record<string, unknown>>;
  readonly onMissing: "skip" | "fail";
  /** `test.skipTag`: the tag expression of the scenarios a run skips. Absent when it is empty. */
  readonly skipTag?: string | undefined;
}

/** One selected node's answer: what the run would do, and the error it would give (the same code and message). */
export interface NodeCheck {
  readonly node: EnvCheckNode;
  readonly outcome: EnvOutcome | undefined;
}

/** The profile's `env` block, as the resolved config holds it. */
interface ResolvedEnvBlock {
  readonly requirements?: Readonly<Record<string, unknown>>;
  readonly onMissing?: "skip" | "fail";
}

/**
 * The environment a loaded project is checked under: the layers (`.env`, `.env.<profile>`, the two `.local` files, the
 * process) read once for the profile, and the config's `env` block. Throws an AM2524 `EnvError` for a `.env` file that does
 * not parse.
 */
export const inputOf = (loaded: LoadedProject, model: ProjectModel, processEnv: NodeJS.ProcessEnv): EnvCheckInput => {
  const environment = model.profile?.name ?? loaded.input.profile?.name ?? "default";
  const resolved = loaded.resolved as { env?: ResolvedEnvBlock; test?: { skipTag?: string } };
  const block = resolved.env;
  const skipTag = resolveSkipTag(resolved.test?.skipTag);
  return {
    ...(skipTag !== undefined ? { skipTag } : {}),
    pool: loadEnvPool({ root: loaded.root, environment, processEnv }),
    environment,
    requirements: block?.requirements ?? {},
    onMissing: block?.onMissing ?? "skip",
  };
};

/**
 * What a run does with each node a selected scenario runs on, by the code the run uses (`envOutcome`): one outcome per
 * node, with each node's variables read from the pool once. Nothing here reads a value into a message. Sorted: the root
 * first, then by id.
 */
export const checkNodes = (model: ProjectModel, nodes: ReadonlyMap<string, TreeNodeLike> | undefined, input: EnvCheckInput): NodeCheck[] => {
  const read = new Map<string, ResolvedNodeEnv>();
  const resolve = (meta: { readonly path: string; readonly env: unknown }): ResolvedNodeEnv => {
    let resolved = read.get(meta.path);
    if (resolved === undefined) {
      try {
        resolved = resolveNodeEnv(meta.env as Parameters<typeof resolveNodeEnv>[0], input.pool);
        // As the run does when it reads a node (`resolvedOf` in suite-tree): a secret joins the redactor as soon as it is resolved.
        registerSecrets(resolved.secrets);
      } catch (error) {
        // A `.narrow()` guard or a validator that throws something that is not a parse failure: the run fails that node's scenarios with it.
        throw new NodeEnvError(meta.path, error);
      }
      read.set(meta.path, resolved);
    }
    return resolved;
  };
  const skips: Skips = input.skipTag === undefined ? () => false : createTagMatcher(input.skipTag, "test.skipTag in the config");
  const selected = [...scenariosByNode(model, nodes, skips)].sort(([a], [b]) => (a === "root" ? -1 : b === "root" ? 1 : a < b ? -1 : a > b ? 1 : 0));
  return selected.map(([id, { chain, scenarios }]): NodeCheck => {
    if (chain.length === 0) {
      // No node of the tree is under this feature: it declares no env and requires nothing.
      return { node: { node: id, status: "ok", scenarios, missing: [], invalid: [] }, outcome: undefined };
    }
    const outcome = masked(envOutcome(chain.map(outcomeNode), input, resolve));
    return { node: nodeOf(id, scenarios, outcome), outcome };
  });
};

/**
 * An outcome with every registered secret masked, as an error that leaves the run is (`redactOutcome` in suite-tree): a
 * variable that is not a secret can be wrong in a way that quotes a value that is one, and a message names the value it was given.
 * Whatever the report, the preflight or a diagnostic prints from an outcome goes through here first.
 */
const masked = (outcome: EnvOutcome): EnvOutcome => {
  if (outcome.status === "ok") {
    return outcome;
  }
  if (outcome.status === "skipped") {
    return { ...outcome, unmet: redact(outcome.unmet), reason: redact(outcome.reason) };
  }
  if (outcome.code === "AM2525") {
    return { ...outcome, unmet: redact(outcome.unmet), error: redactError(outcome.error, { copy: true }) as typeof outcome.error };
  }
  return {
    ...outcome,
    resolved: { ...outcome.resolved, invalid: outcome.resolved.invalid.map((problem) => ({ ...problem, message: redact(problem.message) })) },
    error: redactError(outcome.error, { copy: true }) as typeof outcome.error,
  };
};

/** A node's row of the document, from what the run would do with it. */
const nodeOf = (id: string, scenarios: number, outcome: EnvOutcome): EnvCheckNode => {
  if (outcome.status === "ok") {
    return { node: id, status: "ok", scenarios, missing: [], invalid: [] };
  }
  if (outcome.status === "skipped") {
    return { node: id, status: "pending", scenarios, unmet: outcome.node === id ? outcome.unmet : outcome.reason, missing: [], invalid: [] };
  }
  if (outcome.code === "AM2525") {
    return { node: id, status: "failed", scenarios, unmet: outcome.node === id ? outcome.unmet : `"${outcome.node}" ${outcome.unmet}`, missing: [], invalid: [] };
  }
  return { node: id, status: "failed", scenarios, missing: outcome.resolved.missing, invalid: outcome.resolved.invalid };
};


/** The suite-tree nodes the project declared, when the load saw a tree (introspection mode does; a project with no suite tree has none). */
export const treeNodesOf = (loaded: LoadedProject): ReadonlyMap<string, TreeNodeLike> | undefined =>
  (loaded.live as { tree?: { nodes?: ReadonlyMap<string, TreeNodeLike> } } | undefined)?.tree?.nodes;
