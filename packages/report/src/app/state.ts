import { computed, effect, signal } from "@preact/signals";

import type { NotSelected } from "../model/not-selected.js";
import type { CoverageDoc } from "../model/coverage.js";
import {
  buildSeries,
  flakiness,
  historyNote,
  type Flakiness,
  type HistoryPoint,
  type Series,
} from "../model/history.js";
import { nodeTitle, within } from "../model/project.js";
import { isProblem } from "../model/summary.js";
import {
  emptyCounts,
  failsRun,
  type NodeInfo,
  type ReportConfig,
  type Run,
  type Scenario,
  type Status,
  type StatusCounts,
  type TreeNode,
} from "../model/types.js";

export const run = signal<Run | null>(null);
/** The scenarios the tag filter left out. `run` holds none of them. */
export const notSelected = signal<NotSelected[]>([]);
export const config = signal<ReportConfig>({});
/** The coverage documents the report was built with. Empty: the report has no Coverage tab. */
export const coverage = signal<CoverageDoc[]>([]);
/**
 * The history the report was built with, oldest first, this run last. Empty: the report has no
 * History tab and no trends.
 */
export const history = signal<HistoryPoint[]>([]);

// ---- route --------------------------------------------------------------------------------------------

export interface Route {
  page: "overview" | "features" | "history" | "panel";
  feature?: string;
  scenario?: string;
  /** The id of a run-level panel: `#/x/<id>`. */
  panel?: string;
}

const parse = (): Route => {
  const hash = decodeURIComponent(
    location.hash.replace(/^#\/?/, "").split("?")[0] ?? ""
  );
  const [head, tail] = hash.split("/");
  if (head === "s" && tail) {
    return { page: "features", scenario: tail };
  }
  if (head === "f" && tail) {
    return { page: "features", feature: hash.slice(2) };
  }
  if (head === "x" && tail) {
    return { page: "panel", panel: hash.slice(2) };
  }
  // `#/coverage` is the Coverage panel's address from before panels had one of their own.
  if (head === "coverage") {
    return { page: "panel", panel: "coverage" };
  }
  if (head === "history") {
    return { page: "history" };
  }
  return head === "features" ? { page: "features" } : { page: "overview" };
};

export const route = signal<Route>(parse());
addEventListener("hashchange", () => {
  route.value = parse();
});
export const go = (hash: string): void => {
  location.hash = hash;
};

// ---- the Features tab on a phone: the list, then the detail -------------------------------------------

/** One column: the same width the stylesheet stacks the panes at. */
export const isNarrow = (): boolean =>
  matchMedia("(max-width: 760px)").matches;

/** Marks the history entry of a detail opened from the list, so Back can return to that entry. */
const FROM_LIST = { fromList: true };

export function openFromTree(hash: string): void {
  const fromList =
    route.value.page === "features" &&
    !route.value.scenario &&
    !route.value.feature;
  go(hash);
  if (fromList) {
    window.history?.replaceState(FROM_LIST, "");
  }
}

/**
 * From a detail to the list. A detail opened from the list goes back to it, as the browser's Back would; one
 * reached another way (a deep link, a link from another page) is replaced by the list.
 */
export function backToTree(): void {
  if ((window.history?.state as typeof FROM_LIST | null)?.fromList) {
    window.history.back();
  } else {
    location.replace("#/features");
  }
}

/** After a detail has filtered the tree: on a phone, show the tree it filtered. */
export function showFilteredTree(): void {
  if (isNarrow()) {
    backToTree();
  }
}

// ---- theme and density --------------------------------------------------------------------------------

function stored<T extends string>(key: string): T | null {
  try {
    return localStorage.getItem(key) as T | null;
  } catch {
    return null;
  }
}
function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode: the choice lasts for the visit.
  }
}

export const theme = signal<"light" | "dark">(
  stored<"light" | "dark">("autometa-theme") ??
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);
effect(() => {
  document.documentElement.dataset.theme = theme.value;
  remember("autometa-theme", theme.value);
});

export const density = signal<"comfortable" | "compact">(
  stored<"comfortable" | "compact">("autometa-density") ?? "comfortable"
);
effect(() => {
  document.documentElement.dataset.density = density.value;
  remember("autometa-density", density.value);
});

// ---- what counts as wrong -----------------------------------------------------------------------------

export { isProblem };
export const scenarioFailsRun = (scenario: Scenario): boolean =>
  scenario.done && failsRun(scenario.status);
export const statusOf = (scenario: Scenario): Status =>
  scenario.done ? scenario.status : "unknown";

// ---- indexes, computed once per run -------------------------------------------------------------------

export const byKey = computed(
  () =>
    new Map(
      (run.value?.scenarios ?? []).map((scenario) => [scenario.key, scenario])
    )
);
export const featureOf = (scenario: Scenario) =>
  (run.value as Run).features[scenario.featureIdx];
export const stepDefs = computed(
  () => new Map((run.value?.stepDefs ?? []).map((def) => [def.id, def]))
);

const haystack = computed(() => {
  const map = new Map<string, string>();
  for (const scenario of run.value?.scenarios ?? []) {
    const text = [
      scenario.name,
      scenario.uri,
      scenario.tags.join(" "),
      scenario.steps.map((step) => step.text).join(" "),
      scenario.error?.message ?? "",
      scenario.outcome?.reason ?? "",
    ].join(" ");
    map.set(scenario.key, text.toLowerCase());
  }
  return map;
});

// ---- history: per scenario, over the runs in `history` -----------------------------------------------

/** Scenario key to its statuses over the runs. */
export const series = computed<Map<string, Series>>(() =>
  buildSeries(history.value)
);
/** Scenario key to what its history says: flips, failures, how long it has been failing. */
export const flaky = computed<Map<string, Flakiness>>(
  () =>
    new Map(
      [...series.value].map(([key, one]) => [key, flakiness(one)] as const)
    )
);
/** "new since last run" or "failing for 3 runs", for a scenario that is failing; nothing otherwise. */
export const noteFor = (key: string): string | undefined => {
  const found = flaky.value.get(key);
  return found === undefined ? undefined : historyNote(found);
};

/** What the History tab shows: set by the tab's own controls, and by the overview's links to it. */
export type HistorySort = "problems" | "flaky" | "failing" | "slow" | "name";
export const hSort = signal<HistorySort>("problems");
export const hOnlyFlaky = signal(false);
export const hQuery = signal("");

// ---- the project's structure: groups, then modules, then features -------------------------------------

export const hasGroups = computed(
  () => run.value?.nodes?.some((node) => node.kind === "group") ?? false
);
export const treeModePick = signal<"features" | "nodes" | null>(
  stored<"features" | "nodes">("autometa-tree")
);
export const treeMode = computed<"features" | "nodes">(() =>
  hasGroups.value ? treeModePick.value ?? "nodes" : "features"
);
export function setTreeMode(mode: "features" | "nodes"): void {
  treeModePick.value = mode;
  remember("autometa-tree", mode);
}
export const nodeById = computed(
  () =>
    new Map<string, NodeInfo>(
      (run.value?.nodes ?? []).map((node) => [node.id, node])
    )
);

/** Group and module containers holding the feature trees. Features on the root follow the groups. */
function buildForest(current: Run): TreeNode[] {
  const nodes = current.nodes ?? [];
  const boxes = new Map<string, TreeNode>();
  for (const node of nodes) {
    if (node.kind !== "root") {
      boxes.set(node.id, {
        id: `n:${node.id}`,
        kind: node.kind === "module" ? "module" : "group",
        name: nodeTitle(node),
        keyword: node.kind === "module" ? "Module" : "Group",
        tags: [],
        children: [],
      });
    }
  }
  const top: TreeNode[] = [];
  for (const node of nodes) {
    const box = boxes.get(node.id);
    if (!box) {
      continue;
    }
    const parent =
      node.parent && node.parent !== "root"
        ? boxes.get(node.parent)
        : undefined;
    (parent ? parent.children : top).push(box);
  }
  const loose: TreeNode[] = [];
  for (const feature of current.features) {
    const box = feature.node ? boxes.get(feature.node) : undefined;
    (box ? box.children : loose).push(feature.tree);
  }
  const prune = (tree: TreeNode): boolean => {
    tree.children = tree.children.filter((child) =>
      child.kind === "group" || child.kind === "module" ? prune(child) : true
    );
    return tree.children.length > 0;
  };
  return [...top.filter(prune), ...loose];
}

export const forest = computed<TreeNode[]>(() => {
  const current = run.value;
  if (!current) {
    return [];
  }
  return treeMode.value === "nodes"
    ? buildForest(current)
    : current.features.map((feature) => feature.tree);
});
const featureIdxByTree = computed(
  () =>
    new Map(
      (run.value?.features ?? []).map((feature) => [
        feature.tree.id,
        feature.idx,
      ])
    )
);

/** scenario key -> ids of the rows above it (group, module, feature, rule, outline, examples), outermost first. */
export const ancestors = computed(() => {
  const map = new Map<string, string[]>();
  const walk = (node: TreeNode, path: string[]): void => {
    if (node.kind === "scenario") {
      if (node.scenarioKey) {
        map.set(node.scenarioKey, path);
      }
      return;
    }
    node.children.forEach((child) => walk(child, [...path, node.id]));
  };
  forest.value.forEach((tree) => walk(tree, []));
  return map;
});

/** Initial expansion: small runs open the containers that hold a problem; all-green containers stay closed. */
export function initialExpansion(current: Run): Set<string> {
  const open = new Set<string>();
  if (current.scenarios.length > 200) {
    return open;
  }
  const scenarios = new Map(
    current.scenarios.map((scenario) => [scenario.key, scenario])
  );
  const walk = (node: TreeNode): boolean => {
    if (node.kind === "scenario") {
      const scenario = node.scenarioKey
        ? scenarios.get(node.scenarioKey)
        : undefined;
      return !scenario || !scenario.done || isProblem(scenario);
    }
    let wrong = false;
    for (const child of node.children) {
      wrong = walk(child) || wrong;
    }
    if (wrong) {
      open.add(node.id);
    }
    return wrong;
  };
  current.features.forEach((feature) => walk(feature.tree));
  if (current.nodes) {
    buildForest(current).forEach(walk);
  }
  return open;
}

// ---- filters ------------------------------------------------------------------------------------------

export const fText = signal("");
export const fStatuses = signal<Set<Status>>(new Set());
export const fTags = signal<Set<string>>(new Set());
/** A group or module (`orders-api`, `orders-api/orders`): only the scenarios in it and below. */
export const fNode = signal<string | null>(null);
export const filterActive = computed(
  () =>
    !!fText.value ||
    fStatuses.value.size > 0 ||
    fTags.value.size > 0 ||
    !!fNode.value
);

export const matchSet = computed<Set<string> | null>(() => {
  const current = run.value;
  if (!filterActive.value || !current) {
    return null;
  }
  const terms = fText.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const statuses = fStatuses.value;
  const tags = fTags.value;
  const node = fNode.value;
  const matches = new Set<string>();
  for (const scenario of current.scenarios) {
    if (statuses.size && !statuses.has(statusOf(scenario))) {
      continue;
    }
    if (tags.size && !scenario.tags.some((tag) => tags.has(tag))) {
      continue;
    }
    if (node && !within(current.features[scenario.featureIdx]?.node, node)) {
      continue;
    }
    const text = haystack.value.get(scenario.key) ?? "";
    if (terms.length && !terms.every((term) => text.includes(term))) {
      continue;
    }
    matches.add(scenario.key);
  }
  return matches;
});

export const tagCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const scenario of run.value?.scenarios ?? []) {
    for (const tag of scenario.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]);
});

// ---- tree rows: flattened, filtered, virtualised in the view ------------------------------------------

export interface Row {
  id: string;
  node: TreeNode;
  depth: number;
  counts: StatusCounts;
  total: number;
  scenario?: Scenario | undefined;
  featureIdx: number;
}

export const expanded = signal<Set<string>>(new Set());

export const rows = computed<Row[]>(() => {
  const current = run.value;
  if (!current) {
    return [];
  }
  const matches = matchSet.value;
  const open = expanded.value;
  const auto = filterActive.value;
  const scenarios = byKey.value;
  const featureIdx = featureIdxByTree.value;
  // The rows of one subtree, itself first, or null when the filter hides all of it.
  const walk = (
    node: TreeNode,
    depth: number,
    feature: number,
    into: Row[]
  ): Row | null => {
    if (node.kind === "scenario") {
      const scenario = node.scenarioKey
        ? scenarios.get(node.scenarioKey)
        : undefined;
      if (matches && !(node.scenarioKey && matches.has(node.scenarioKey))) {
        return null;
      }
      const counts = emptyCounts();
      counts[scenario ? statusOf(scenario) : "unknown"] += 1;
      const row: Row = {
        id: node.scenarioKey ?? node.id,
        node,
        depth,
        counts,
        total: 1,
        scenario,
        featureIdx: feature,
      };
      into.push(row);
      return row;
    }
    const here =
      node.kind === "feature" ? featureIdx.get(node.id) ?? feature : feature;
    const self: Row = {
      id: node.id,
      node,
      depth,
      counts: emptyCounts(),
      total: 0,
      featureIdx: here,
    };
    const kids: Row[] = [];
    for (const child of node.children) {
      const sub: Row[] = [];
      const row = walk(child, depth + 1, here, sub);
      if (!row) {
        continue;
      }
      for (const status of Object.keys(row.counts) as Status[]) {
        self.counts[status] += row.counts[status];
      }
      self.total += row.total;
      if (auto || open.has(node.id)) {
        kids.push(...sub);
      }
    }
    if (matches && self.total === 0) {
      return null;
    }
    into.push(self, ...kids);
    return self;
  };
  const out: Row[] = [];
  forest.value.forEach((tree) => walk(tree, 0, -1, out));
  return out;
});

// Opening a scenario (from the overview, a link, or the keyboard) opens the containers above it.
effect(() => {
  const key = route.value.scenario;
  const path = key ? ancestors.value.get(key) : undefined;
  if (!path) {
    return;
  }
  const open = expanded.peek();
  if (path.every((id) => open.has(id))) {
    return;
  }
  expanded.value = new Set([...open, ...path]);
});

// Passed scenarios are hidden in the tree by default, through the status filter (DESIGN.md 7). The
// default selects every status the run has but passed; a run with nothing but passes shows all.
export const defaultStatuses = signal<Set<Status> | null>(null);
export function applyDefaultFilter(current: Run): void {
  const present = new Set<Status>(current.scenarios.map(statusOf));
  const hasPassed = present.delete("passed");
  const hidden = hasPassed && present.size > 0 ? present : null;
  defaultStatuses.value = hidden;
  if (hidden) {
    fStatuses.value = hidden;
  }
}
/** The status filter is still the one the report chose (any change by the reader makes a new Set). */
export const filterIsDefault = computed(
  () =>
    !!defaultStatuses.value &&
    fStatuses.value === defaultStatuses.value &&
    !fText.value &&
    !fTags.value.size &&
    !fNode.value
);
// A link to a passed scenario lifts the default filter rather than leaving the row hidden.
effect(() => {
  const key = route.value.scenario;
  if (!key || !filterIsDefault.value) {
    return;
  }
  const scenario = byKey.value.get(key);
  if (scenario && !fStatuses.value.has(statusOf(scenario))) {
    fStatuses.value = new Set();
  }
});
