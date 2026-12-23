import { plural } from "../format.js";
import { nodeTitle, ownerOf, within } from "../../model/project.js";
import {
  emptyCounts,
  type NodeInfo,
  type Scenario,
  type StatusCounts,
} from "../../model/types.js";
import {
  fNode,
  isProblem,
  nodeById,
  run,
  showFilteredTree,
  statusOf,
} from "../state.js";
import { summarizeNode } from "../../model/summary.js";
import { allHeld, MiniBar, toneOf } from "./bits.js";
import { StatusMark } from "./icons.js";
import { nodeContext, panelTabs, Tabbed } from "./Panels.js";
import { NotPassing } from "./Scenario.js";

const countsOf = (list: readonly Scenario[]): StatusCounts => {
  const counts = emptyCounts();
  list.forEach((scenario) => (counts[statusOf(scenario)] += 1));
  return counts;
};

/** A group or module in the detail pane: what it holds, what is not passing, its modules and features. */
export function NodeView({ id }: { id: string }) {
  const current = run.value;
  const nodeId = id.slice(2);
  const node = nodeById.value.get(nodeId);
  if (!current || !node) {
    return <div class="empty">Select a feature or scenario.</div>;
  }
  const features = current.features.filter((feature) =>
    within(feature.node, nodeId)
  );
  const scenarios = current.scenarios.filter((scenario) =>
    within(current.features[scenario.featureIdx]?.node, nodeId)
  );
  const bad = scenarios.filter(isProblem);
  const children = (current.nodes ?? []).filter(
    (child) => child.parent === nodeId
  );
  // From the root's child down to this node's parent: each links to its own page.
  const trail: NodeInfo[] = [];
  for (
    let up = node.parent === undefined ? undefined : nodeById.value.get(node.parent);
    up !== undefined && up.kind !== "root" && trail.length < 32;
    up = up.parent === undefined ? undefined : nodeById.value.get(up.parent)
  ) {
    trail.unshift(up);
  }
  const owner = ownerOf(nodeId, current.nodes ?? []);
  const kind = node.kind === "module" ? "module" : "group";
  const summary = (
    <>
      {bad.length > 0 && <NotPassing list={bad} />}
      {children.length > 0 && (
        <>
          <h3>Modules</h3>
          <ul class="nodelist">
            {children.map((child) => {
              const inside = scenarios.filter((scenario) =>
                within(current.features[scenario.featureIdx]?.node, child.id)
              );
              const wrong = inside.filter(isProblem).length;
              return (
                <li key={child.id} class={wrong ? "" : "quiet"}>
                  <a href={`#/f/n:${child.id}`}>{nodeTitle(child)}</a>
                  <span class="note">
                    {wrong ? `${wrong} not passing` : "all passed"} ·{" "}
                    {plural(inside.length, "scenario")}
                  </span>
                  <MiniBar counts={countsOf(inside)} total={inside.length} />
                </li>
              );
            })}
          </ul>
        </>
      )}
      <h3>Features</h3>
      <ul class="nodelist">
        {features.map((feature) => {
          const inside = scenarios.filter(
            (scenario) => scenario.featureIdx === feature.idx
          );
          const summary = summarizeNode(current, feature, feature.tree);
          const wrong = summary.notPassing.length;
          const note = [
            wrong ? `${wrong} not passing` : "",
            summary.notRun ? `${summary.notRun} did not run` : "",
          ]
            .filter(Boolean)
            .join(", ");
          return (
            <li key={feature.idx} class={summary.green ? "quiet" : ""}>
              <a href={`#/f/${feature.tree.id}`}>{feature.name}</a>
              <span class="note">
                {note || "all passed"} · {plural(inside.length, "scenario")}
              </span>
              <MiniBar counts={countsOf(inside)} total={inside.length} />
            </li>
          );
        })}
      </ul>
    </>
  );
  return (
    <article class="scn" aria-labelledby="nd-title">
      <p class="crumbs">
        <span class="kw-in">
          {node.kind === "module" ? "Module" : "Group"}
          {trail.length > 0 ? " in" : ""}
        </span>
        {trail.map((up) => (
          <span key={up.id}>
            <a href={`#/f/n:${up.id}`}>{nodeTitle(up)}</a>
          </span>
        ))}
        {node.dir && <span class="mono">{node.dir}</span>}
      </p>
      <h2 id="nd-title">{nodeTitle(node)}</h2>
      <p class="meta">
        {bad.length === 0 ? (
          <span class="stat t-passed">
            <StatusMark status="passed" size={14} label={false} />
            All {plural(scenarios.length, "scenario")} passed
          </span>
        ) : (
          <span class={`stat t-${toneOf(bad)}`}>
            <StatusMark status={toneOf(bad)} size={14} label={false} />
            {bad.length} of {plural(scenarios.length, "scenario")}{" "}
            {allHeld(bad) ? "held" : "not passing"}
          </span>
        )}
        <span class="muted">{plural(features.length, "feature")}</span>
        {owner && (
          <span class="muted">
            Owner <strong class="fgc">{owner.owner}</strong>
            {owner.inherited && " (inherited)"}
          </span>
        )}
        <button
          class="linkish"
          onClick={() => {
            fNode.value = nodeId;
            showFilteredTree();
          }}
        >
          Filter the tree to this {kind}
        </button>
      </p>
      <Tabbed
        label={`${node.kind === "module" ? "Module" : "Group"} sections`}
        tabs={[
          { id: "summary", title: "Summary", body: () => summary },
          ...panelTabs("node", nodeContext(current, node, scenarios), nodeId),
        ]}
      />
    </article>
  );
}
