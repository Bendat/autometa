import { readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

import { loadEnvPool, registerEnvironmentSecrets, registerMaskNames, registerPoolSecrets, runIdentity, type MaskNames } from "@autometa/env";
import { parseGherkin, type SimpleFeature } from "@autometa/gherkin";
import { registerTracing, type TracingConfig } from "@autometa/tracing";

import { AM1015, AM2108, AM2506, ProjectError } from "../diagnostics";
import { MANIFEST_ENV_VAR } from "../manifest";
import { recordProjectRoot, type ProjectRootState } from "../project-root";
import {
  isVisible,
  nodeForFeature,
  nodeForFile,
  nodeIdOf,
  toPosix,
  type NodeId,
  type NodeOrigin,
  type NodeScope,
  type ProjectDiagnostic,
  type QuarantineHold,
  type StepId,
} from "../pure/core";
import { toProjectPath, type RunEnvironment, type RunPlan, type RunStep } from "../run";
import { readTreeRegistry, type TreeLive } from "../tree/collect";
import type { FeatureHost, TreeExecutorLike, TreeRegistry } from "../tree/types";
import { getProject, getProjectSync, type GetProjectOptions, type ProjectHandle } from "./get-project";
import { finishTreeEntry } from "./tree-entry";

/** The groups of files a feature's node loads before it runs. */
export type RootKind = "events" | "support" | "steps";

export interface FeatureEntryOptions extends GetProjectOptions {
  /** The feature file's text. Read from the project when omitted. */
  readonly source?: string | undefined;
  /**
   * Which roots to import, in this order: `events`, then `support` (the `parameterTypes`, `support`,
   * `hooks` and `app` roots and any other), then the feature's node's `steps`. Defaults to all three.
   * Every host loads all three; narrowing is for tools that only need some of the files.
   */
  readonly roots?: readonly RootKind[] | undefined;
  /**
   * A project the caller already read with `getProject`, so each feature does not look it up again
   * (a manifest is read from disk on every lookup). The options that choose a project are then ignored.
   */
  readonly project?: ProjectHandle | undefined;
  /**
   * What builds a feature's environment when the imported files made no suite tree (no `defineSuite()` ran) and
   * the process has no suite-tree executor either, because no file imported `@autometa/autometa`. The standalone
   * runtime passes the suite tree's own, so a project with features and no step files still runs and reports each
   * step undefined. Without it that project's feature stops with AM2506.
   */
  readonly executor?: TreeExecutorLike | undefined;
  /**
   * The host the feature runs on, and whether its process is the whole run (D-109). A host whose process is not the
   * whole run (`wholeRun: false`) refuses a feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook
   * reaches, with AM2534. Absent: the caller's process is the run (a program that calls `featureEntry` for every
   * feature itself), and the run's fixtures and hooks run.
   */
  readonly host?: FeatureHost | undefined;
}

/** Everything a host needs to register one feature file. */
export interface FeatureEntry {
  /** The feature's uri: relative to the project root, forward slashes. */
  readonly uri: string;
  /** The parsed feature, with `uri` set. */
  readonly feature: SimpleFeature;
  readonly project: ProjectHandle;
  /** The node the feature runs on, as the scope rules name it. */
  readonly scope: NodeScope;
  readonly node: NodeId;
  /** The rule that decided the node. */
  readonly nodeOrigin: NodeOrigin;
  /** The resolved config as the manifest carries it: JSON, with no functions. */
  readonly config: unknown;
  /** The files imported for this feature, absolute, in load order. */
  readonly files: readonly string[];
  /** The steps environment the feature runs in. */
  readonly environment: RunEnvironment;
  /** The environment's plan with this feature, its rules and its scenarios added, each seeing `visibleSteps`. */
  readonly plan: RunPlan;
  /** The step definitions the feature can use, in the order they are tried. */
  readonly visibleSteps: readonly RunStep[];
  /** The model's id for each visible step, in the same order. */
  readonly visibleStepIds: readonly StepId[];
  readonly definitions: TreeLive;
  readonly diagnostics: readonly ProjectDiagnostic[];
  /**
   * The quarantine file's entries that hold in this feature (D-128): for each, the scenario's line, the outline rows it
   * covers and the entry itself. Empty when the project has no file or nothing in it holds here. An entry that is expired,
   * names no scenario or is ambiguous holds nothing, and is not here.
   */
  readonly quarantine: readonly QuarantineHold[];
}

/** What is known about a feature before any of its step files are imported. */
interface Placement {
  readonly uri: string;
  readonly feature: SimpleFeature;
  readonly scope: NodeScope;
  readonly nodeOrigin: NodeOrigin;
  readonly diagnostics: readonly ProjectDiagnostic[];
  /** The files to import, relative to the project root, in load order. */
  readonly loadedFiles: readonly string[];
}

/** Places the feature on its node and lists the files that node loads. Pure, given the project. */
const placeFeature = (project: ProjectHandle, uriOrPath: string, options: FeatureEntryOptions): Placement => {
  const { model, index, root } = project;

  const absolute = isAbsolute(uriOrPath) ? uriOrPath : resolve(root, uriOrPath);
  const uri = toProjectPath(root, isAbsolute(uriOrPath) ? relative(root, absolute) : uriOrPath);

  const feature = parseGherkin(options.source ?? readFileSync(absolute, "utf8"));
  if (!feature.uri) {
    feature.uri = uri;
  }

  const placed = nodeForFeature(index, { uri, tags: feature.tags });
  const failures = placed.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (failures.length > 0) {
    throw new ProjectError(failures);
  }
  const scope = placed.node;
  // Only a @scope tag can name a group that is not declared; the file rules only produce declared ones.
  if (scope.kind !== "root" && !index.groups.some((entry) => entry.group === scope.group)) {
    const wanted = nodeIdOf(scope);
    throw new ProjectError([
      {
        code: AM2108,
        severity: "error",
        message: `Feature "${uri}" is placed on "${wanted}" by its @scope tag, but group "${scope.group}" is not declared in config.modules.groups.`,
        uri,
        node: wanted,
      },
    ]);
  }

  const kinds = options.roots ?? (["events", "support", "steps"] as const);
  const stepFiles = model.files?.steps ?? model.nodes.flatMap((node) => node.files.steps);
  const wanted: string[] = [];
  for (const kind of kinds) {
    if (kind === "events") {
      wanted.push(...(model.files?.events ?? []));
    } else if (kind === "support") {
      wanted.push(...(model.files?.support ?? []));
    } else {
      wanted.push(...stepFiles.filter((file) => !index.scoped || isVisible(nodeForFile(index, file), scope)));
    }
  }
  return {
    uri,
    feature,
    scope,
    nodeOrigin: placed.origin,
    diagnostics: placed.diagnostics,
    loadedFiles: Array.from(new Set(wanted)),
  };
};

/**
 * The suite tree the feature runs on. A project whose files made no node (no `defineSuite()` ran) has nothing to
 * register, but a feature still runs on its node with no steps and no hooks, and every step is undefined. That
 * needs an executor to build the environment: the one the process holds (a file imported `@autometa/autometa`), or the
 * one the host passes.
 */
const registryFor = (uri: string, options: FeatureEntryOptions): TreeRegistry => {
  const registry = readTreeRegistry();
  if (registry !== undefined && registry.nodes.size > 0) {
    return registry;
  }
  const executor = registry?.executor ?? options.executor;
  if (!executor) {
    throw new ProjectError([
      {
        code: AM2506,
        severity: "error",
        message:
          `Feature "${uri}" has no suite tree to run on: the project's files made no node, and nothing in this process can build an environment. ` +
          "Declare the root with defineSuite() from @autometa/autometa in a file listed under roots.steps.",
        uri,
      },
    ]);
  }
  return { nodes: new Map(), registrations: [], executor };
};

/** Reads what the imported files registered on the suite tree, checks it against the model, and builds the entry. */
const finishEntry = (project: ProjectHandle, placement: Placement, options: FeatureEntryOptions): FeatureEntry => {
  const { uri, feature, scope, loadedFiles } = placement;
  return finishTreeEntry({
    project,
    uri,
    feature,
    scope,
    nodeOrigin: placement.nodeOrigin,
    diagnostics: placement.diagnostics,
    loadedFiles,
    registry: registryFor(uri, options),
    ...(options.host ? { host: options.host } : {}),
    ...(project.manifestPath ? { manifestPath: toPosix(project.manifestPath) } : {}),
  });
};

/**
 * The config's `openapi.specs`, recorded with the root so a client can resolve `spec: "name"` (D-175). The model's config is
 * the resolved config as JSON, whether this process resolved it or read it from the manifest.
 */
const openapiSpecsOf = (project: ProjectHandle): ProjectRootState["openapiSpecs"] =>
  (project.model.config.data as { openapi?: { specs?: ProjectRootState["openapiSpecs"] } } | undefined)?.openapi?.specs;

/**
 * Registers the variables the resolved config lists in `reporting.redact` (D-96 item 3), from the run's environment pool:
 * the `.env` layers of the project and the process environment, read the way the tree reads them. The names come from
 * the project's resolved config, so a worker has them without a second channel. A config that lists none reads no file.
 */
const registerRedactedNames = (project: ProjectHandle): void => {
  const config = project.model.config.data as
    | { reporting?: { redact?: readonly string[]; mask?: MaskNames }; tracing?: TracingConfig }
    | undefined;
  // `tracing`: the headers the HTTP client adds, and the spans the run exports. Registered even when the config has none,
  // so another project's setting goes. A process `autometa run` started has had its config warnings from that command.
  registerTracing(config?.tracing, {
    runId: runIdentity().id,
    environment: project.model.profile?.name ?? "default",
    warnings: !process.env[MANIFEST_ENV_VAR]?.trim(),
  });
  // `reporting.mask` names headers, query parameters and JSON fields (never values): the HTTP client masks them in every exchange.
  if (config?.reporting?.mask) {
    registerMaskNames(config.reporting.mask);
  }
  const names = config?.reporting?.redact ?? [];
  if (names.length === 0) {
    return;
  }
  // The same root and profile the suite tree's env pool is built from, so both read the same values.
  registerPoolSecrets(names, loadEnvPool({ root: project.root, environment: project.model.profile?.name ?? "default" }));
};

/**
 * Everything between a feature file and the host: reads the project (`getProject`), places the
 * feature on its node, imports the files that node can see with the host's own `load` (so the host's
 * transforms, caches and watch mode apply), reads what they registered on the suite tree, checks it
 * against the manifest (`bind`), builds the environment for the node, and builds the plan the feature
 * runs against.
 *
 * The visibility rules are the ones in `@autometa/project/pure`; nothing here decides them. Under
 * `stepScoping: "scoped"` a feature on `back-office` imports the root's step files and that group's
 * (and, for a module, the files on its path), and no other group's.
 *
 * @param uriOrPath the feature, relative to the project root or absolute.
 * @param load imports one absolute file path and returns its exports; called once per file, in order.
 * @throws ProjectError AM1010 when the manifest is stale, AM1011 when it is unreadable, AM2108 when the
 *   feature cannot be placed.
 */
export const featureEntry = async (
  uriOrPath: string,
  load: (absoluteFile: string) => unknown,
  options: FeatureEntryOptions = {}
): Promise<FeatureEntry> => {
  // Every host builds its feature entries in its own worker, so this is where each worker's run starts (D-96 item 1).
  registerEnvironmentSecrets();
  const project = options.project ?? (await getProject(options));
  registerRedactedNames(project);
  const placement = placeFeature(project, uriOrPath, options);
  recordProjectRoot(project.root, openapiSpecsOf(project));
  for (const file of placement.loadedFiles) {
    await load(resolve(project.root, file));
  }
  return finishEntry(project, placement, options);
};

/**
 * `featureEntry` for a host that loads synchronously: Jest's transform output and Playwright's
 * CommonJS mode collect a file's tests without being able to wait. It is the same function in the
 * same order: `getProjectSync` for the project, then placement, then `load` once per file, then
 * the tree's registrations, `bind`, environment and plan. `load` must return each module's exports directly (pass
 * `require`); a promise there is a mistake, so it throws rather than collect nothing.
 *
 * @throws ProjectError as `featureEntry` does, and AM1015 when `load` returns a promise.
 */
export const featureEntrySync = (
  uriOrPath: string,
  load: (absoluteFile: string) => unknown,
  options: FeatureEntryOptions = {}
): FeatureEntry => {
  registerEnvironmentSecrets();
  const project = options.project ?? getProjectSync(options);
  registerRedactedNames(project);
  const placement = placeFeature(project, uriOrPath, options);
  recordProjectRoot(project.root, openapiSpecsOf(project));
  for (const file of placement.loadedFiles) {
    const loaded = load(resolve(project.root, file));
    if (typeof (loaded as { then?: unknown } | null | undefined)?.then === "function") {
      throw new ProjectError([
        {
          code: AM1015,
          severity: "error",
          message: `featureEntrySync: loading "${file}" returned a promise. A synchronous host must pass a loader that returns the module's exports (require); use featureEntry where the host can wait.`,
          file,
        },
      ]);
    }
  }
  return finishEntry(project, placement, options);
};
