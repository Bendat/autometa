import type { ProjectDiagnostic } from "./diagnostics";
import type { FeatureModel, NodeModel, ProjectModel, StepDef } from "./model";

/** One step a feature cannot use, and why. */
export type HiddenStep = {
  readonly step: StepDef;
  /** The node the step is defined on. */
  readonly definedOn: string;
  readonly reason: string;
};

/** The answer to "why does this feature run here, and which steps does it see?". */
export type Explanation = {
  readonly uri: string;
  readonly name: string;
  readonly selected: boolean;
  readonly node: { readonly id: string; readonly kind: NodeModel["kind"]; readonly name: string };
  /** The rule that decided the node. */
  readonly nodeOrigin: FeatureModel["nodeOrigin"];
  /** The rule in a sentence. */
  readonly reason: string;
  readonly scoping: ProjectModel["scoping"];
  /** The steps the feature can use, most specific first: the order they are tried in. */
  readonly visible: readonly StepDef[];
  /** Steps defined in the project that the feature cannot use. Empty when `scoping` is `global`. */
  readonly hidden: readonly HiddenStep[];
  /** Findings about this feature (AM2108). */
  readonly diagnostics: readonly ProjectDiagnostic[];
};

const describeNode = (node: NodeModel): string =>
  node.kind === "root" ? "the root" : `${node.kind} "${node.id}"`;

const reasonFor = (feature: FeatureModel, node: NodeModel): string => {
  switch (feature.nodeOrigin) {
    case "path":
      return `Its file is in ${node.dir ? `"${node.dir}", the folder of ` : "the folder of "}${describeNode(node)}.`;
    case "hoisted-directory":
      return `It sits below a features root, and the folder it is in names ${describeNode(node)} (hoistedFeatures.scope is "directory").`;
    case "scope-tag":
      return `Its @scope tag names ${describeNode(node)}.`;
    default:
      return "No group or module folder holds it and it has no @scope tag, so it runs on the root.";
  }
};

/**
 * Explains where a feature runs and what steps it sees: the rule that decided its node, the steps
 * it can use in the order they are tried, and the steps it cannot use with the node each is defined
 * on. Returns `undefined` when the model has no feature with that `uri`.
 */
export const explain = (model: ProjectModel, uri: string): Explanation | undefined => {
  const feature = model.features.find((candidate) => candidate.uri === uri);
  if (!feature) {
    return undefined;
  }
  const node = model.nodes.find((candidate) => candidate.id === feature.node);
  if (!node) {
    return undefined;
  }

  const visibleIds = new Set(node.visible.steps);
  const visible = node.visible.steps
    .map((id) => model.steps[id])
    .filter((step): step is StepDef => step !== undefined);
  const hidden: HiddenStep[] = Object.values(model.steps)
    .filter((step) => !visibleIds.has(step.id))
    .map((step) => ({
      step,
      definedOn: step.node,
      reason: `Defined on ${step.node === "root" ? "the root" : `"${step.node}"`}, which a feature on ${
        node.kind === "root" ? "the root" : `"${node.id}"`
      } does not see.`,
    }));

  return {
    uri: feature.uri,
    name: feature.name,
    selected: feature.selected,
    node: { id: node.id, kind: node.kind, name: node.name },
    nodeOrigin: feature.nodeOrigin,
    reason: reasonFor(feature, node),
    scoping: model.scoping,
    visible,
    hidden,
    diagnostics: model.diagnostics.filter((diagnostic) => diagnostic.uri === feature.uri),
  };
};

const expressionText = (step: StepDef): string =>
  step.expression.kind === "regexp"
    ? `/${step.expression.source}/${step.expression.flags}`
    : `"${step.expression.source}"`;

const stepLine = (step: StepDef): string => {
  const where = step.source.file
    ? `  (${step.source.file}${step.source.line !== undefined ? `:${step.source.line}` : ""})`
    : "";
  return `${step.keyword} ${expressionText(step)}  [${step.node}${step.pack !== undefined ? `, pack ${step.pack}` : ""}]${where}`;
};

/** Plain text for an {@link Explanation}, the form `autometa steps --explain` prints. */
export const formatExplanation = (explanation: Explanation): string => {
  const lines = [
    `${explanation.uri} runs on ${explanation.node.kind === "root" ? "the root" : `${explanation.node.kind} "${explanation.node.id}"`}.`,
    `  ${explanation.reason}`,
    explanation.scoping === "scoped"
      ? "  Step scoping is on: it sees steps from its own node and the nodes above it."
      : "  Step scoping is off (global): it sees every step.",
    "",
    `Steps it sees, in the order they are tried (${explanation.visible.length}):`,
    ...explanation.visible.map((step) => `  ${stepLine(step)}`),
  ];
  if (explanation.hidden.length > 0) {
    lines.push("", `Steps it does not see (${explanation.hidden.length}):`);
    for (const entry of explanation.hidden) {
      lines.push(`  ${stepLine(entry.step)}`, `    ${entry.reason}`);
    }
  }
  for (const diagnostic of explanation.diagnostics) {
    lines.push("", `${diagnostic.code} ${diagnostic.severity}: ${diagnostic.message}`);
  }
  return lines.join("\n");
};
