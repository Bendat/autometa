/**
 * The scenarios a run did not select: its tag filter (`--tags`, `test.tagFilter`, `test.exclude`) left them out. The stream
 * writes each as a test case that never ran, with the reason `tag-filter`. That is not a skipped scenario, which the run
 * selected: the report counts the two apart and lists these only when asked, as the terminal does. The run's digest keeps
 * them as marked leaves of its feature trees (so shards can be combined), and nowhere else.
 */
import type { FeatureInfo, Run, Scenario, TreeNode } from "./types.js";

export interface NotSelected {
  name: string;
  uri: string;
  line?: number | undefined;
}

/** Whether nothing ran of a scenario because the filter left it out. A step may skip with any words, but it takes time or follows steps that ran. */
export const isNotSelected = (scenario: Scenario): boolean =>
  scenario.done &&
  scenario.status === "skipped" &&
  scenario.outcome?.reason === "tag-filter" &&
  scenario.durationMs === 0 &&
  [...scenario.steps, ...scenario.hooks].every((each) => each.status === "skipped");

/**
 * The run as the app shows it, and the scenarios it did not select. A Rule, outline, Examples block or feature with nothing
 * but those is taken out too, unless the feature failed outside its scenarios.
 */
export function selectedOnly(run: Run): { run: Run; notSelected: NotSelected[] } {
  const notSelected: NotSelected[] = [];
  const prune = (node: TreeNode, uri: string): TreeNode | undefined => {
    if (node.notSelected) {
      notSelected.push({ name: node.name, uri, line: node.line });
      return undefined;
    }
    const children = node.children.map((child) => prune(child, uri)).filter((child): child is TreeNode => child !== undefined);
    return children.length === 0 && node.children.length > 0 ? undefined : { ...node, children };
  };
  const features: FeatureInfo[] = [];
  const indexOf = new Map<number, number>();
  for (const feature of run.features) {
    const tree =
      prune(feature.tree, feature.uri) ??
      (run.problems.some((problem) => problem.uri === feature.uri) ? { ...feature.tree, children: [] } : undefined);
    if (tree !== undefined) {
      indexOf.set(feature.idx, features.length);
      features.push({ ...feature, idx: features.length, tree });
    }
  }
  if (notSelected.length === 0) {
    return { run, notSelected };
  }
  const scenarios = run.scenarios.map((scenario) => ({
    ...scenario,
    featureIdx: indexOf.get(scenario.featureIdx) ?? scenario.featureIdx,
  }));
  return { run: { ...run, features, scenarios }, notSelected };
}
