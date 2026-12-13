import { plural } from "../format.js";
import { within } from "../../model/project.js";
import {
  emptyCounts,
  type Scenario,
  type StatusCounts,
} from "../../model/types.js";
import { fNode, isProblem, nodeById, run, statusOf } from "../state.js";
import { summarizeNode } from "../../model/summary.js";
import { MiniBar } from "./bits.js";
import { StatusMark } from "./icons.js";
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
  return (
    <article class="scn" aria-labelledby="nd-title">
      <p class="crumbs">
        <span class="kw-in">
          {node.kind === "module" ? "Module" : "Group"}
          {node.parent && node.parent !== "root" ? (
            <> in {node.parent}</>
          ) : null}
        </span>
        {node.dir && <span class="mono">{node.dir}</span>}
      </p>
      <h2 id="nd-title">{node.name}</h2>
      <p class="meta">
        {bad.length === 0 ? (
          <span class="stat t-passed">
            <StatusMark status="passed" size={14} label={false} />
            All {plural(scenarios.length, "scenario")} passed
          </span>
        ) : (
          <span class="stat t-failed">
            <StatusMark status="failed" size={14} label={false} />
            {bad.length} of {plural(scenarios.length, "scenario")} not passing
          </span>
        )}
        <span class="muted">{plural(features.length, "feature")}</span>
        <button class="linkish" onClick={() => (fNode.value = nodeId)}>
          Filter the tree to{" "}
          {node.kind === "module" ? "this module" : "this group"}
        </button>
      </p>
      <div role="tabpanel">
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
                    <a href={`#/f/n:${child.id}`}>{child.name}</a>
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
      </div>
    </article>
  );
}
