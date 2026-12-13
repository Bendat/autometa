import { useMemo, useState } from "preact/hooks";

import { fmtDate, fmtMs, firstLine, plural, STATUS_LABEL } from "../format.js";
import { within } from "../../model/project.js";
import {
  SEVERITY,
  STATUSES,
  type Run,
  type Scenario,
  type Status,
} from "../../model/types.js";
import {
  fNode,
  fStatuses,
  go,
  hasGroups,
  isProblem,
  run,
  scenarioFailsRun,
} from "../state.js";
import { Disclosure, Ring } from "./bits.js";
import { Icon, StatusMark } from "./icons.js";

/** A message with its numbers and quoted values blurred, so "total 3.00, expected 2.50" and "total 4.00, expected 2.50" are one cause. */
const blur = (message: string): string =>
  (message.split("\n")[0] ?? "")
    .replace(/\d+(\.\d+)?/g, "N")
    .replace(/"[^"]*"/g, '"…"')
    .slice(0, 90);

const openTree = (status?: Status): void => {
  fStatuses.value = status ? new Set([status]) : new Set();
  go("#/features");
};
const openNode = (id: string): void => {
  fNode.value = id;
  go(`#/f/n:${id}`);
};

/** The one status that stands for a list of scenarios: the worst. */
const worstOf = (list: readonly Scenario[]): Status =>
  SEVERITY.find((status) =>
    list.some((scenario) => scenario.status === status)
  ) ?? "failed";

function ScenarioLinks({
  list,
  max = 3,
}: {
  list: readonly Scenario[];
  max?: number;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, max);
  return (
    <ul class="sclinks">
      {shown.map((scenario) => (
        <li key={scenario.key}>
          <a href={`#/s/${scenario.key}`}>{scenario.name}</a>
        </li>
      ))}
      {list.length > max && (
        <li>
          <button
            class="linkish"
            onClick={() => setAll(!all)}
            aria-expanded={all}
          >
            {all ? "Show fewer" : `Show ${list.length - max} more`}
          </button>
        </li>
      )}
    </ul>
  );
}

function RunProblems({ current }: { current: Run }) {
  if (current.problems.length === 0) {
    return null;
  }
  return (
    <ul class="causes">
      {current.problems.map((problem) => (
        <li key={problem.id} class="cause">
          <StatusMark status={problem.status} />
          <div class="cause-main">
            <p class="cause-msg">
              {problem.code ? `${problem.code}: ` : ""}
              {firstLine(problem.message ?? "The hook did not pass", 240)}
            </p>
            <p class="note">
              {problem.uri ? (
                <span class="mono">{problem.uri}</span>
              ) : (
                problem.name
              )}
              {problem.uri ? ` · ${problem.name}` : ""}
              {problem.node ? ` · ${problem.node}` : ""}
            </p>
          </div>
          <span class="cause-n">before any scenario</span>
        </li>
      ))}
    </ul>
  );
}

export function Overview() {
  const current = run.value;
  if (!current) {
    return null;
  }
  const totals = current.totals;
  const total = current.scenarios.length;
  const [by, setBy] = useState<"cause" | "feature" | "group">(
    hasGroups.value ? "group" : "cause"
  );
  const problems = useMemo(
    () => current.scenarios.filter(isProblem),
    [current]
  );
  const failing = useMemo(
    () => current.scenarios.filter(scenarioFailsRun),
    [current]
  );
  const causes = useMemo(() => {
    const map = new Map<
      string,
      { status: Status; text: string; list: Scenario[] }
    >();
    for (const scenario of problems) {
      const text =
        scenario.error?.message ??
        scenario.outcome?.reason ??
        STATUS_LABEL[scenario.status];
      const key = `${scenario.status}|${blur(text)}`;
      const cause = map.get(key) ?? {
        status: scenario.status,
        text: firstLine(text, 140),
        list: [],
      };
      cause.list.push(scenario);
      map.set(key, cause);
    }
    return [...map.values()].sort(
      (a, b) =>
        b.list.length - a.list.length ||
        SEVERITY.indexOf(a.status) - SEVERITY.indexOf(b.status)
    );
  }, [problems]);
  const byFeature = useMemo(
    () =>
      current.features
        .map((feature) => {
          const inside = current.scenarios.filter(
            (scenario) => scenario.featureIdx === feature.idx
          );
          return { feature, bad: inside.filter(isProblem), n: inside.length };
        })
        .filter((entry) => entry.bad.length)
        .sort((a, b) => b.bad.length - a.bad.length),
    [current]
  );
  // By group: each group's problems, worst first; all-green groups are listed last, quietly. Features
  // that run on the project root, outside any group, are a group of their own: nothing is left out.
  const groups = useMemo(() => {
    const nodes = current.nodes ?? [];
    const entries = nodes
      .filter((node) => node.kind === "group")
      .map((group) => {
        const inside = current.scenarios.filter((scenario) =>
          within(current.features[scenario.featureIdx]?.node, group.id)
        );
        const modules = nodes
          .filter((module) => module.parent === group.id)
          .map((module) => ({
            module,
            bad: inside.filter(
              (scenario) =>
                isProblem(scenario) &&
                within(current.features[scenario.featureIdx]?.node, module.id)
            ),
          }));
        return {
          group,
          n: inside.length,
          bad: inside.filter(isProblem),
          modules,
          isRoot: false,
        };
      });
    const rootInside = current.scenarios.filter((scenario) => {
      const node = current.features[scenario.featureIdx]?.node;
      return node === undefined || node === "root";
    });
    const root = nodes.find((node) => node.kind === "root");
    if (root && nodes.length > 1 && rootInside.length > 0) {
      entries.push({
        group: { ...root, name: "Project root" },
        n: rootInside.length,
        bad: rootInside.filter(isProblem),
        modules: [],
        isRoot: true,
      });
    }
    return entries
      .filter((entry) => entry.n)
      .sort((a, b) => b.bad.length - a.bad.length);
  }, [current]);
  const slowest = useMemo(
    () =>
      [...current.scenarios]
        .sort((a, b) => b.durationMs - a.durationMs)
        .slice(0, 8),
    [current]
  );
  const stepCount = Object.values(current.stepTotals).reduce(
    (sum, n) => sum + n,
    0
  );
  const ci = current.meta.ci;
  const setupFailures = current.problems.length;
  // Green when nothing fails the run. Pending and skipped scenarios do not (D-125), so a run with them is still green.
  const green =
    current.finished &&
    current.success !== false &&
    failing.length === 0 &&
    setupFailures === 0;
  const notRun = totals.pending + totals.skipped;
  const outcome: Status = !current.finished
    ? "unknown"
    : green
    ? "passed"
    : failing.length
    ? worstOf(failing)
    : "failed";
  const title = !current.finished
    ? `${plural(total, "scenario")} so far`
    : green
    ? notRun
      ? `All ${total - notRun} scenarios that ran passed`
      : `All ${plural(total, "scenario")} passed`
    : problems.length
    ? `${problems.length} of ${plural(total, "scenario")} need${
        problems.length === 1 ? "s" : ""
      } attention`
    : "The run did not pass";
  const counts = STATUSES.filter((status) => totals[status] > 0);
  const eyebrow = !current.finished
    ? "Run incomplete"
    : green
    ? "Run passed"
    : "Run failed";
  const environment: [string, string][] = [
    ["Autometa", current.meta.implementation],
    ["Runtime", current.meta.runtime],
    ["Operating system", current.meta.os],
    ["CPU", current.meta.cpu],
    ["CI", ci?.name],
    ["Branch", ci?.branch],
    ["Revision", ci?.revision],
    ["Build", ci?.buildNumber],
  ].filter((entry): entry is [string, string] => !!entry[1]);

  return (
    <div class="ov">
      <section
        class={`hero sheet ${green ? "is-green" : ""}`}
        aria-labelledby="hero-title"
        data-total={total}
      >
        <Ring totals={totals} total={total} />
        <div class="hero-main">
          <p class={`eyebrow t-${outcome}`}>
            <StatusMark status={outcome} size={14} label={false} />
            {eyebrow}
          </p>
          <h2 id="hero-title">{title}</h2>
          {green ? (
            <>
              <p class="reassure">Nothing needs your attention.</p>
              {notRun > 0 && (
                <p class="reassure-note">
                  {[
                    totals.pending ? `${totals.pending} pending` : "",
                    totals.skipped ? `${totals.skipped} skipped` : "",
                  ]
                    .filter(Boolean)
                    .join(" and ")}
                  : they do not fail the run.
                  {totals.pending > 0 && (
                    <button class="linkish" onClick={() => openTree("pending")}>
                      Review pending scenarios
                    </button>
                  )}
                </p>
              )}
            </>
          ) : (
            <p class="counts" role="group" aria-label="Totals by status">
              <button class="linkish" onClick={() => openTree()}>
                {plural(total, "scenario")}
              </button>
              {counts.map((status) => (
                <button
                  key={status}
                  class="linkish cnt"
                  onClick={() => openTree(status)}
                >
                  <StatusMark status={status} size={12} label={false} />
                  {totals[status]} {STATUS_LABEL[status].toLowerCase()}
                </button>
              ))}
              {setupFailures > 0 && (
                <span class="cnt">
                  <StatusMark status="failed" size={12} label={false} />
                  {plural(setupFailures, "failure")} before any scenario
                </span>
              )}
            </p>
          )}
          {groups.length > 0 && (
            <p class="bygroup" aria-label="By group">
              {groups.map(({ group, bad, isRoot }) => (
                <span key={group.id} class={`g ${bad.length ? "bad" : ""}`}>
                  <StatusMark
                    status={bad.length ? worstOf(bad) : "passed"}
                    size={12}
                    label={false}
                  />
                  {isRoot ? (
                    <span class="gname">{group.name}</span>
                  ) : (
                    <button class="linkish" onClick={() => openNode(group.id)}>
                      {group.name}
                    </button>
                  )}
                  <span>
                    {bad.length ? `${bad.length} not passing` : "all passed"}
                  </span>
                </span>
              ))}
            </p>
          )}
          <p class="runmeta">
            <span>{fmtDate(current.startedAt)}</span>
            <span>{fmtMs(current.durationMs)}</span>
            {ci?.branch && <span>{ci.branch}</span>}
            {ci?.revision && (
              <span class="mono">{ci.revision.slice(0, 7)}</span>
            )}
            {ci?.url && (
              <a href={ci.url} target="_blank" rel="noreferrer noopener">
                CI run <Icon name="external" size={12} />
              </a>
            )}
          </p>
          {green && (
            <p class="hero-actions">
              <a class="btn" href="#/features">
                Browse features <Icon name="arrow" size={14} />
              </a>
            </p>
          )}
        </div>
      </section>

      {!green && (
        <section class="attention sheet" aria-labelledby="att-title">
          <div class="sec-head">
            <h2 id="att-title">Needs attention</h2>
            {problems.length > 0 && (
              <div class="seg" role="group" aria-label="Group problems by">
                <button
                  aria-pressed={by === "cause"}
                  onClick={() => setBy("cause")}
                >
                  By cause
                </button>
                <button
                  aria-pressed={by === "feature"}
                  onClick={() => setBy("feature")}
                >
                  By feature
                </button>
                {groups.length > 0 && (
                  <button
                    aria-pressed={by === "group"}
                    onClick={() => setBy("group")}
                  >
                    By group
                  </button>
                )}
              </div>
            )}
          </div>
          <RunProblems current={current} />
          {by === "group" ? (
            <ul class="causes">
              {groups
                .filter((entry) => entry.bad.length)
                .map(({ group, bad, n, modules, isRoot }) => (
                  <li key={group.id} class="cause">
                    <StatusMark status={worstOf(bad)} />
                    <div class="cause-main">
                      <p class="cause-msg">
                        {isRoot ? (
                          group.name
                        ) : (
                          <a href={`#/f/n:${group.id}`}>{group.name}</a>
                        )}
                      </p>
                      {modules
                        .filter((entry) => entry.bad.length)
                        .map(({ module, bad: moduleBad }) => (
                          <div key={module.id} class="modline">
                            <span class="note">
                              Module{" "}
                              <a href={`#/f/n:${module.id}`}>{module.name}</a>
                            </span>
                            <ScenarioLinks list={moduleBad} />
                          </div>
                        ))}
                      {(() => {
                        const loose = bad.filter(
                          (scenario) =>
                            current.features[scenario.featureIdx]?.node ===
                            group.id
                        );
                        return loose.length ? (
                          <div class="modline">
                            <span class="note">
                              {isRoot
                                ? "Outside any group"
                                : "In the group itself"}
                            </span>
                            <ScenarioLinks list={loose} />
                          </div>
                        ) : null;
                      })()}
                    </div>
                    <span class="cause-n">
                      {bad.length} of {n} not passing
                      <span class="thin" aria-hidden="true">
                        <i style={{ width: `${(100 * bad.length) / n}%` }} />
                      </span>
                    </span>
                  </li>
                ))}
              {groups.some((entry) => !entry.bad.length) && (
                <li class="cause quiet-groups">
                  <StatusMark status="passed" />
                  <div class="cause-main">
                    <p class="cause-msg muted">
                      {groups
                        .filter((entry) => !entry.bad.length)
                        .map((entry, at) => (
                          <span key={entry.group.id}>
                            {at > 0 && ", "}
                            <a href={`#/f/n:${entry.group.id}`}>
                              {entry.group.name}
                            </a>
                          </span>
                        ))}
                      : all passed
                    </p>
                  </div>
                  <span />
                </li>
              )}
            </ul>
          ) : by === "cause" ? (
            <ul class="causes">
              {causes.map((cause) => (
                <li key={`${cause.status}|${cause.text}`} class="cause">
                  <StatusMark status={cause.status} />
                  <div class="cause-main">
                    <p class="cause-msg">{cause.text}</p>
                    <ScenarioLinks list={cause.list} />
                  </div>
                  <span class="cause-n">
                    {plural(cause.list.length, "scenario")}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <ul class="causes">
              {byFeature.map(({ feature, bad, n }) => (
                <li key={feature.idx} class="cause">
                  <StatusMark status={worstOf(bad)} />
                  <div class="cause-main">
                    <p class="cause-msg">
                      <a href={`#/f/${feature.tree.id}`}>{feature.name}</a>
                    </p>
                    <ScenarioLinks list={bad} />
                  </div>
                  <span class="cause-n">
                    {bad.length} of {n} not passing
                    <span class="thin" aria-hidden="true">
                      <i style={{ width: `${(100 * bad.length) / n}%` }} />
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section class="about" id="about" aria-labelledby="about-title">
        <h2 id="about-title" class="quiet-h">
          About this run
        </h2>
        <Disclosure
          title="Environment"
          summary={environment
            .slice(0, 3)
            .map((entry) => entry[1])
            .join(" · ")}
        >
          <table class="t kvt">
            <tbody>
              {environment.map(([name, value]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td class="mono">{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Disclosure>
        <Disclosure
          title="Slowest scenarios"
          summary={
            slowest[0]
              ? `${slowest[0].name} · ${fmtMs(slowest[0].durationMs)}`
              : ""
          }
        >
          <table class="t">
            <tbody>
              {slowest.map((scenario) => (
                <tr key={scenario.key}>
                  <td>
                    <a href={`#/s/${scenario.key}`}>{scenario.name}</a>
                  </td>
                  <td class="r num">{fmtMs(scenario.durationMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Disclosure>
        <Disclosure
          title="Steps"
          summary={`${stepCount} steps · ${current.stepTotals.failed} failed`}
        >
          <table class="t kvt">
            <tbody>
              {STATUSES.filter((status) => current.stepTotals[status]).map(
                (status) => (
                  <tr key={status}>
                    <th scope="row">
                      <span class={`stat t-${status}`}>
                        <StatusMark status={status} size={12} label={false} />
                        {STATUS_LABEL[status]}
                      </span>
                    </th>
                    <td class="num">{current.stepTotals[status]}</td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        </Disclosure>
      </section>
    </div>
  );
}
