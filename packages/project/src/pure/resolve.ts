import { AM1204, AM1205, AM2108, AM2532, type ProjectDiagnostic } from "./diagnostics";
import { shortHash } from "./hash";
import { duplicateIdsOf, indistinctFindings } from "./indistinct";
import type {
  FeatureModel,
  HookDef,
  HookInput,
  NodeId,
  NodeModel,
  ProjectInput,
  ProjectModel,
  ScenarioModel,
  SelectionInput,
  StepDef,
  StepId,
  StepInput,
} from "./model";
import {
  createScopeIndex,
  nodeForFeature,
  nodeForFile,
  nodeIdOf,
  nodeRank,
  isVisible,
  orderByRank,
  type NodeScope,
  type ScopeIndex,
} from "./nodes";
import { absolutePath, isPathUnder, normalizePath, relativePath } from "./paths";
import { idsOf, matchQuarantine, type QuarantineScenario } from "./quarantine";
import { selectNodes } from "./select";
import { createTagMatcher } from "./tags";

/**
 * The part of an expression an id is derived from. A RegExp with flags carries them (`regexp/i`), since `/x/` and
 * `/x/i` match different text. A flagless RegExp and a Cucumber expression keep the kind they always had, so their
 * ids do not change.
 */
const expressionKindOf = (expression: { readonly kind: string; readonly flags?: string }): string =>
  expression.kind === "regexp" && expression.flags ? `regexp/${expression.flags}` : expression.kind;

/**
 * The model's step id: a short hash of node, keyword, expression kind (with a RegExp's flags) and source, plus an
 * ordinal for repeats.
 */
export const deriveStepId = (
  node: NodeId,
  keyword: string,
  expression: { readonly kind: string; readonly source: string; readonly flags?: string },
  ordinal = 1
): StepId => {
  const base = shortHash(node, keyword, expressionKindOf(expression), expression.source);
  return ordinal > 1 ? `${base}-${ordinal}` : base;
};

/** The model's scenario id: a short hash of the feature's uri and the loader's key for the scenario. */
export const deriveScenarioId = (uri: string, astId: string): string => shortHash(uri, astId);

/**
 * Gives every step its node and its derived id, in registration order. A step's node is the one its
 * registration names (`node`, set by the suite tree), else the one its file sits in (`root` for a step with
 * no file); a node that registers the same keyword and
 * expression twice gets `-2`, `-3` on the repeats. `resolveProject` and the collectors both use
 * this, so an id means the same thing wherever it was derived.
 */
export const deriveStepIds = (
  index: ScopeIndex,
  steps: readonly Pick<StepInput, "keyword" | "expression" | "source" | "node">[]
): { readonly node: NodeId; readonly id: StepId }[] => {
  const seen = new Map<string, number>();
  return steps.map((step) => {
    const file = step.source?.file;
    const node = step.node ?? nodeIdOf(file ? nodeForFile(index, file) : { kind: "root" });
    const key = `${node}|${step.keyword}|${expressionKindOf(step.expression)}|${step.expression.source}`;
    const ordinal = (seen.get(key) ?? 0) + 1;
    seen.set(key, ordinal);
    return { node, id: deriveStepId(node, step.keyword, step.expression, ordinal) };
  });
};

/**
 * Gives every hook its node and its derived id, in registration order, as {@link deriveStepIds} does
 * for steps: the id is a short hash of node, kind, description and tags, with `-2`, `-3` on repeats.
 * `resolveProject` and the collectors both use this, so a hook has the same id in every process.
 */
export const deriveHookIds = (
  index: ScopeIndex,
  hooks: readonly Pick<HookInput, "kind" | "description" | "tags" | "source" | "node">[]
): { readonly node: NodeId; readonly id: string }[] => {
  const seen = new Map<string, number>();
  return hooks.map((hook) => {
    const file = hook.source?.file;
    const node = hook.node ?? nodeIdOf(file ? nodeForFile(index, file) : { kind: "root" });
    const tags = (hook.tags ?? []).join(",");
    const key = [node, hook.kind, hook.description ?? "", tags].join("|");
    const ordinal = (seen.get(key) ?? 0) + 1;
    seen.set(key, ordinal);
    const base = shortHash("hook", node, hook.kind, hook.description ?? "", tags);
    return { node, id: ordinal > 1 ? `${base}-${ordinal}` : base };
  });
};

interface DeclaredNode {
  readonly id: NodeId;
  readonly kind: "root" | "group" | "module";
  readonly name: string;
  /** The display title, when the config gives the node one (D-183). */
  readonly title?: string;
  readonly parent?: NodeId;
  readonly dir?: string;
  readonly scope: NodeScope;
}

/** The node's display title as a spread, present only when the config gives one. */
const titleOf = (index: ScopeIndex, id: NodeId): { readonly title?: string } => {
  // Own keys only: a group may be named like an Object property (`constructor`, `toString`).
  const title = Object.prototype.hasOwnProperty.call(index.titles, id) ? index.titles[id] : undefined;
  return typeof title === "string" ? { title } : {};
};

/** The nodes the config declares, a parent before its children. */
const declareNodes = (index: ScopeIndex): DeclaredNode[] => {
  const options = { caseInsensitive: index.caseInsensitive };
  const nodes: DeclaredNode[] = [{ id: "root", kind: "root", name: "root", scope: { kind: "root" } }];
  for (const entry of index.groups) {
    nodes.push({
      id: entry.group,
      kind: "group",
      name: entry.group,
      ...titleOf(index, entry.group),
      parent: "root",
      dir: entry.root,
      scope: { kind: "group", group: entry.group },
    });
    for (const path of entry.declaredModulePaths) {
      const scope: NodeScope = { kind: "module", group: entry.group, modulePath: path };
      const parentPath = path.slice(0, -1);
      nodes.push({
        id: nodeIdOf(scope),
        kind: "module",
        name: path[path.length - 1] ?? "",
        ...titleOf(index, nodeIdOf(scope)),
        parent:
          parentPath.length > 0
            ? nodeIdOf({ kind: "module", group: entry.group, modulePath: parentPath })
            : entry.group,
        dir: relativePath(index.base, joinPath(entry.rootAbs, path.join("/")), options),
        scope,
      });
    }
  }
  return nodes;
};

/**
 * Finds the declared node a feature really runs on. Only a `@scope` tag can name a node that is not
 * declared: the file rules only ever produce declared groups and modules. The tag can name a module
 * that is not declared, or a group that is not. A module that is not declared falls back to the nearest declared
 * ancestor (the steps it sees are the same). A group that is not declared falls back to the root for the
 * plan, and the run fails that feature (D-63). Both are AM2108.
 */
const declaredNodeFor = (
  scope: NodeScope,
  declared: ReadonlyMap<NodeId, DeclaredNode>,
  uri: string
): { readonly id: NodeId; readonly diagnostic?: ProjectDiagnostic } => {
  const wanted = nodeIdOf(scope);
  if (declared.has(wanted)) {
    return { id: wanted };
  }

  if (scope.kind === "module") {
    let path = scope.modulePath.slice(0, -1);
    while (path.length > 0) {
      const id = nodeIdOf({ kind: "module", group: scope.group, modulePath: path });
      if (declared.has(id)) {
        return {
          id,
          diagnostic: {
            code: AM2108,
            severity: "warning",
            message: `Feature "${uri}" is placed on "${wanted}" by its @scope tag, but that module is not declared. It runs on "${id}" instead.`,
            uri,
            node: wanted,
          },
        };
      }
      path = path.slice(0, -1);
    }
    if (declared.has(scope.group)) {
      return {
        id: scope.group,
        diagnostic: {
          code: AM2108,
          severity: "warning",
          message: `Feature "${uri}" is placed on "${wanted}" by its @scope tag, but that module is not declared. It runs on "${scope.group}" instead.`,
          uri,
          node: wanted,
        },
      };
    }
  }

  const group = scope.kind === "root" ? "root" : scope.group;
  return {
    id: "root",
    diagnostic: {
      code: AM2108,
      severity: "error",
      message: `Feature "${uri}" is placed on "${wanted}" by its @scope tag, but group "${group}" is not declared in config.modules.groups. The run fails this feature; the plan reads it as a root feature.`,
      uri,
      node: wanted,
    },
  };
};

/** The tree call that declares a node, from the root: `root.group("g")`, `root.group("g").module("m")`, `…module("s")` for a submodule. */
const declarationOf = (id: NodeId): string => {
  const [group = id, ...modules] = id.split("/");
  return [`root.group("${group}")`, ...modules.map((name) => `.module("${name}")`)].join("");
};

/**
 * AM2532: a config group or module that the suite tree gives no node, where a selected feature runs. Such a node is
 * empty: its features run on the nearest ancestor that has one, with that ancestor's steps and hooks. The warning is the
 * safety net for a node file that never loaded. Only a selected feature can trigger it, so a `-g`/`-m` run that skips a
 * sibling's files stays quiet. One finding per node, placed on its first selected feature.
 */
const withoutNodeFindings = (
  features: readonly FeatureModel[],
  declared: ReadonlyMap<NodeId, DeclaredNode>,
  treeNodes: ReadonlySet<NodeId>,
  implicit: ReadonlySet<NodeId>
): ProjectDiagnostic[] => {
  const found: ProjectDiagnostic[] = [];
  for (const node of declared.values()) {
    if (node.kind === "root" || treeNodes.has(node.id) || implicit.has(node.id)) {
      continue;
    }
    const runners = features.filter((feature) => feature.selected && feature.node === node.id);
    const first = runners[0];
    if (first === undefined) {
      continue;
    }
    let fallback: NodeId | undefined = node.parent;
    while (fallback !== undefined && !treeNodes.has(fallback)) {
      fallback = declared.get(fallback)?.parent;
    }
    const runsOn = fallback ?? "root";
    const kind = node.kind === "group" ? "group" : "module";
    const declaration = declarationOf(node.id);
    const count = runners.length === 1 ? `Feature "${first.uri}" runs` : `${runners.length} selected features run (first: "${first.uri}")`;
    found.push({
      code: AM2532,
      severity: "warning",
      message:
        `The config declares ${kind} "${node.id}", but the suite tree has no node for it. ${count} on "${node.id}", so it runs on "${runsOn}" instead, ` +
        `with that node's steps and hooks. Fix it by declaring the node in a node file: ${declaration}, ` +
        `or, if its node file exists and was not loaded, by listing that file in roots.steps (or modules.relativeRoots.steps).`,
      uri: first.uri,
      node: node.id,
    });
  }
  return found;
};

/** A selection path normalised; the project root itself (`.`, `./`) is written `.`. */
const stripPath = (value: string): string => normalizePath(value.trim()) || ".";

/** Joins two path pieces with exactly one slash, whatever either is (an empty piece adds none). */
const joinPath = (first: string, second: string): string =>
  first === "" ? second : second === "" ? first : `${first}/${second}`;

const uniqueTags = (...lists: ReadonlyArray<readonly string[] | undefined>): string[] => {
  const seen = new Set<string>();
  for (const list of lists) {
    for (const tag of list ?? []) {
      seen.add(tag);
    }
  }
  return Array.from(seen);
};

/**
 * Builds the project model from data: the config's scope settings, the features, the registered
 * steps, and what the user selected. Nothing is read from disk and no user code runs, so the same
 * call works in the CLI, a language server and a test.
 *
 * - Every feature is placed on a node by {@link nodeForFeature}, which records the rule that decided.
 * - Every step gets a derived id and the node its file sits in.
 * - Every node lists the steps a feature on it can use, most specific first (`visible.steps`).
 * - `-g`, `-m`, `--tags` and explicit paths mark nodes, features and scenarios selected or not; nothing is removed.
 *   A path and the node selection combine as an intersection.
 *
 * Findings come back in `diagnostics` and nothing is thrown for them, with one exception: a tag
 * expression that does not parse throws the parser's error.
 */
export const resolveProject = (input: ProjectInput, selection: SelectionInput = {}): ProjectModel => {
  const index = createScopeIndex({ ...input.config, root: input.root });
  const options = { caseInsensitive: index.caseInsensitive };
  const diagnostics: ProjectDiagnostic[] = [...(input.diagnostics ?? [])];

  const declaredList = declareNodes(index);
  const declared = new Map(declaredList.map((node) => [node.id, node] as const));

  const nodeSelection = selectNodes(index, selection);
  diagnostics.push(...nodeSelection.diagnostics);

  // Steps: derive ids in registration order.
  const derived = deriveStepIds(index, input.steps);
  const stepDefs: StepDef[] = input.steps.map((step, position) => {
    const { id, node } = derived[position] as { id: StepId; node: NodeId };
    return {
      id,
      keyword: step.keyword,
      expression: step.expression,
      node,
      source: step.source ?? {},
      ...(step.pack !== undefined ? { pack: step.pack } : {}),
    };
  });

  // Hooks (only when the project was loaded with definitions).
  const hookDefs: HookDef[] = [];
  if (input.hooks) {
    const derivedHooks = deriveHookIds(index, input.hooks);
    input.hooks.forEach((hook, position) => {
      const { id, node } = derivedHooks[position] as { id: string; node: NodeId };
      hookDefs.push({
        id,
        kind: hook.kind,
        ...(hook.declaredAs !== undefined ? { declaredAs: hook.declaredAs } : {}),
        node,
        ...(hook.description !== undefined ? { description: hook.description } : {}),
        tags: hook.tags ?? [],
        ...(hook.order !== undefined ? { order: hook.order } : {}),
        source: hook.source ?? {},
      });
    });
  }

  // Features.
  const tagMatches = createTagMatcher(selection.tags);
  const selectionPaths = (selection.paths ?? []).filter((path) => path.trim().length > 0).map(stripPath);
  const abs = (path: string): string => absolutePath(index.base, path);
  // "." names the project root, which holds every feature, so it selects them all whatever else is listed.
  const selectsEverything = selectionPaths.includes(".");
  const underAnyPath = (uri: string): boolean =>
    selectionPaths.length === 0 ||
    selectsEverything ||
    selectionPaths.some((path) => isPathUnder(abs(uri), abs(path), options));

  const features: FeatureModel[] = input.features.map((feature) => {
    const tags = feature.tags ?? [];
    const placed = nodeForFeature(index, { uri: feature.uri, tags });
    diagnostics.push(...placed.diagnostics);
    const resolved = declaredNodeFor(placed.node, declared, feature.uri);
    if (resolved.diagnostic) {
      diagnostics.push(resolved.diagnostic);
    }

    const nodeSelected = nodeSelection.selected.has(resolved.id) && underAnyPath(feature.uri);
    const scenarios: ScenarioModel[] = (feature.scenarios ?? []).map((scenario) => {
      const effectiveTags = uniqueTags(tags, scenario.ruleTags, scenario.tags);
      const blocks = scenario.exampleTags !== undefined && scenario.exampleTags.length > 0 ? scenario.exampleTags : undefined;
      const keeps = blocks?.map((block) => tagMatches(uniqueTags(effectiveTags, block)));
      // Rows a run executes: those of the Examples blocks the tag expression keeps.
      const rows = scenario.exampleRows;
      const keptRows =
        keeps !== undefined && rows !== undefined && rows.length === keeps.length
          ? rows.reduce((sum, count, index) => sum + (keeps[index] ? count : 0), 0)
          : undefined;
      return {
        id: deriveScenarioId(feature.uri, scenario.id),
        name: scenario.name,
        line: scenario.line,
        kind: scenario.kind,
        ...(scenario.rule !== undefined ? { rule: scenario.rule } : {}),
        ...(scenario.rule !== undefined && scenario.ruleTags !== undefined ? { ruleTags: scenario.ruleTags } : {}),
        tags: effectiveTags,
        ...(scenario.examples !== undefined ? { examples: scenario.examples } : {}),
        ...(keptRows !== undefined && keptRows !== scenario.examples ? { selectedExamples: keptRows } : {}),
        ...(keeps !== undefined && keeps.some(Boolean) && !keeps.every(Boolean)
          ? { keptBlocks: keeps.flatMap((kept, block) => (kept ? [block] : [])) }
          : {}),
        ...(blocks !== undefined && blocks.some((block) => block.length > 0) ? { exampleTags: blocks } : {}),
        selected: nodeSelected && (keeps !== undefined ? keeps.some(Boolean) : tagMatches(effectiveTags)),
        ...(scenario.steps !== undefined ? { steps: scenario.steps } : {}),
      };
    });

    const selected = nodeSelected && (scenarios.length === 0 || scenarios.some((s) => s.selected));
    if (selected) {
      diagnostics.push(...indistinctFindings(feature.uri, tags, feature.scenarios ?? []));
    }

    return {
      uri: feature.uri,
      ...(feature.hash !== undefined ? { hash: feature.hash } : {}),
      name: feature.name,
      tags,
      node: resolved.id,
      nodeOrigin: placed.origin,
      selected,
      scenarios,
      ...(feature.emptyBlocks !== undefined ? { emptyBlocks: feature.emptyBlocks } : {}),
      ...(feature.modeTags !== undefined && feature.modeTags.length > 0 ? { modeTags: feature.modeTags } : {}),
      ...(feature.reservedTags !== undefined && feature.reservedTags.length > 0 ? { reservedTags: feature.reservedTags } : {}),
    };
  });

  // The quarantine file's entries, matched to every scenario of the project: the selection does not change what an entry
  // names, so an entry for a scenario this run leaves out is still found, and one that names nothing is found whatever
  // the selection.
  const quarantine =
    input.quarantine === undefined
      ? undefined
      : matchQuarantine(
          input.quarantine.entries,
          (input.quarantine.against ?? input.features).flatMap((feature): QuarantineScenario[] =>
            (feature.scenarios ?? []).map((scenario) => ({
              uri: feature.uri,
              name: scenario.name,
              line: scenario.line,
              kind: scenario.kind,
              ...(scenario.rule !== undefined ? { rule: scenario.rule } : {}),
              ids: idsOf(scenario.tags ?? []),
              ...(scenario.exampleCells !== undefined ? { rows: scenario.exampleCells } : {}),
            }))
          ),
          { today: input.quarantine.today }
        );

  // Ids are the project's, so a duplicate is looked for in every feature, not the selected ones.
  const duplicateIds = duplicateIdsOf(input.quarantine?.against ?? input.projectFeatures ?? input.features);

  // Nodes: own and visible steps.
  const stepsByNode = new Map<NodeId, StepDef[]>();
  for (const step of stepDefs) {
    const list = stepsByNode.get(step.node) ?? [];
    list.push(step);
    stepsByNode.set(step.node, list);
  }
  const scopeOfStep = (step: StepDef): NodeScope =>
    declared.get(step.node)?.scope ?? (step.source.file ? nodeForFile(index, step.source.file) : { kind: "root" });

  // Step files the step roots match, by the node whose folder holds them, in load order.
  const rootStepFiles = new Map<NodeId, string[]>();
  for (const file of input.files?.steps ?? []) {
    const owner = nodeIdOf(nodeForFile(index, file));
    const list = rootStepFiles.get(owner) ?? [];
    list.push(file);
    rootStepFiles.set(owner, list);
  }
  const hooksByNode = new Map<NodeId, HookDef[]>();
  for (const hook of hookDefs) {
    const list = hooksByNode.get(hook.node) ?? [];
    list.push(hook);
    hooksByNode.set(hook.node, list);
  }

  // AM2532: needs the tree's node ids, which only a load with the suite tree gives.
  if (input.treeNodes !== undefined) {
    diagnostics.push(...withoutNodeFindings(features, declared, new Set(input.treeNodes), new Set(input.implicitModules)));
  }

  const nodes: NodeModel[] = declaredList.map((node) => {
    const own = stepsByNode.get(node.id) ?? [];
    const visible = index.scoped
      ? orderByRank(
          stepDefs.filter((step) => isVisible(scopeOfStep(step), node.scope)),
          (step) => nodeRank(scopeOfStep(step))
        )
      : stepDefs;
    const stepFiles = Array.from(
      new Set([
        ...(rootStepFiles.get(node.id) ?? []),
        ...own.map((step) => step.source.file).filter((file): file is string => file !== undefined),
      ])
    );
    return {
      id: node.id,
      kind: node.kind,
      name: node.name,
      ...(node.title !== undefined ? { title: node.title } : {}),
      ...(node.parent !== undefined ? { parent: node.parent } : {}),
      selected: nodeSelection.selected.has(node.id),
      ...(node.dir !== undefined ? { dir: node.dir } : {}),
      files: {
        steps: stepFiles,
        features: features.filter((feature) => feature.node === node.id).map((feature) => feature.uri),
      },
      own: {
        steps: own.map((step) => step.id),
        ...(input.hooks ? { hooks: (hooksByNode.get(node.id) ?? []).map((hook) => hook.id) } : {}),
      },
      visible: { steps: visible.map((step) => step.id) },
    };
  });

  // Explicit paths that cannot meet the selection (AM1204), and a selection that picks nothing (AM1205).
  if (nodeSelection.active) {
    const selectedDirs = nodes
      .filter((node) => node.selected && node.dir !== undefined)
      .map((node) => node.dir as string);
    for (const path of selectionPaths) {
      const touches =
        path === "." ||
        selectedDirs.some(
          (dir) => isPathUnder(abs(path), abs(dir), options) || isPathUnder(abs(dir), abs(path), options)
        );
      if (!touches) {
        diagnostics.push({
          code: AM1204,
          severity: "warning",
          message: `The path "${path}" is entirely outside the selected groups and modules, so it selects no features.`,
          uri: path,
        });
      }
    }
  }
  const anySelection =
    nodeSelection.active ||
    selectionPaths.length > 0 ||
    (selection.tags !== undefined && selection.tags.trim().length > 0);
  if (anySelection && !features.some((feature) => feature.scenarios.some((scenario) => scenario.selected))) {
    diagnostics.push({
      code: AM1205,
      severity: "warning",
      message: "The selection matches no scenarios.",
    });
  }

  const selectionModel = {
    groups: [...(selection.groups ?? [])],
    modules: [...(selection.modules ?? [])],
    ...(selection.tags !== undefined && selection.tags.trim().length > 0 ? { tags: selection.tags.trim() } : {}),
    paths: selectionPaths,
  };

  const steps: Record<StepId, StepDef> = {};
  for (const step of stepDefs) {
    steps[step.id] = step;
  }

  const configModel = {
    ...(input.configFile?.path !== undefined ? { path: input.configFile.path } : {}),
    ...(input.configFile?.hash !== undefined ? { hash: input.configFile.hash } : {}),
  };

  const revParts: unknown[] = [
    "autometa.project/v1",
    configModel.hash ?? "",
    selectionModel,
    index.stepScoping,
    features.map((feature) => [feature.uri, feature.hash ?? ""]),
    stepDefs.map((step) => [step.id, step.source.file ?? "", step.source.line ?? 0]),
  ];
  // Two profiles over the same files differ in their resolved config, so both are part of the revision:
  // the manifest is named by it, and one profile must never overwrite another's.
  if (input.profile !== undefined || input.configData !== undefined) {
    revParts.push(input.profile ?? null, input.configData ?? null);
  }
  if (input.fileHashes) {
    revParts.push(Object.entries(input.fileHashes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }
  // The file lists a worker imports, so a step file added or removed without changing a definition (a setup
  // file that registers nothing) still gives a new revision and so a new manifest, not a rewrite of one that
  // workers of an earlier run may still be reading.
  if (input.files) {
    revParts.push([input.files.events, input.files.support, input.files.steps, input.files.stepGlobs ?? []]);
  }
  if (input.hooks) {
    revParts.push(hookDefs.map((hook) => [hook.id, hook.source.file ?? "", hook.source.line ?? 0]));
  }
  // Only when the project has the file, so a project without one keeps the revision it had.
  if (input.quarantine) {
    revParts.push(["quarantine", input.quarantine.entries]);
  }
  const rev = shortHash(JSON.stringify(revParts));

  const hooks: Record<string, HookDef> = {};
  for (const hook of hookDefs) {
    hooks[hook.id] = hook;
  }

  return {
    schema: "autometa.project/v1",
    rev,
    root: input.root,
    config: {
      ...configModel,
      ...(input.configData !== undefined ? { data: input.configData } : {}),
    },
    ...(input.profile !== undefined ? { profile: input.profile } : {}),
    ...(input.definitions !== undefined ? { definitions: input.definitions } : {}),
    ...(input.files !== undefined ? { files: input.files } : {}),
    scoping: index.stepScoping,
    selection: selectionModel,
    nodes,
    features,
    steps,
    ...(input.hooks ? { hooks } : {}),
    diagnostics,
    ...(quarantine !== undefined ? { quarantine } : {}),
    ...(duplicateIds.length > 0 ? { duplicateIds } : {}),
  };
};
