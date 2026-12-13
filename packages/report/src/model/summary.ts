import type {
  FeatureInfo,
  Run,
  RunProblem,
  Scenario,
  TreeNode,
} from "./types.js";

/**
 * "Wrong" in the design-language sense (DESIGN.md 1.1): anything a reader should look at. Pending
 * is wrong in that sense but does not fail the run; `failsRun` is the narrower question.
 */
export const isProblem = (scenario: Scenario): boolean =>
  scenario.done &&
  scenario.status !== "passed" &&
  scenario.status !== "skipped";

/** The scenarios a node declares in the feature file, ran or not. */
export const countTree = (node: TreeNode): number =>
  node.kind === "scenario"
    ? 1
    : node.children.reduce((total, child) => total + countTree(child), 0);

/** The keys of the scenarios under a node that ran: a scenario that never started has no key. */
export const keysIn = (
  node: TreeNode,
  into = new Set<string>()
): Set<string> => {
  if (node.kind === "scenario") {
    if (node.scenarioKey) {
      into.add(node.scenarioKey);
    }
  } else {
    node.children.forEach((child) => keysIn(child, into));
  }
  return into;
};

export interface NodeSummary {
  /** Scenarios the file declares under the node (an outline counts one per Examples row). */
  total: number;
  /** Of those, the ones that started and have a result. */
  ran: number;
  /** Declared but never run: the feature failed first, or the run stopped, or a filter left them out. */
  notRun: number;
  /** The scenarios that ran and a reader should look at. */
  notPassing: Scenario[];
  /** Failures of the feature itself, from feature-failure records: nothing under it ran. */
  failures: RunProblem[];
  /** Every declared scenario ran and none needs attention, and the feature did not fail. */
  green: boolean;
}

/**
 * What a feature, Rule, outline or Examples block can honestly say about its scenarios. It is told
 * from what ran: a scenario the run never started is not a passed scenario, and a feature that
 * failed before it began is not green.
 */
export function summarizeNode(
  run: Run,
  feature: FeatureInfo,
  node: TreeNode
): NodeSummary {
  const keys = keysIn(node);
  const ran = run.scenarios.filter(
    (scenario) => keys.has(scenario.key) && scenario.done
  );
  const notPassing = ran.filter(isProblem);
  const total = countTree(node);
  const notRun = Math.max(0, total - ran.length);
  const failures =
    notRun > 0
      ? run.problems.filter((problem) => problem.uri === feature.uri)
      : [];
  return {
    total,
    ran: ran.length,
    notRun,
    notPassing,
    failures,
    green: notPassing.length === 0 && notRun === 0 && failures.length === 0,
  };
}
