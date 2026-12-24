import { useMemo, useState } from "preact/hooks";

import {
  fmtDate,
  fmtMs,
  fmtSpan,
  firstLine,
  plural,
  STATUS_LABEL,
} from "../format.js";
import { loadSummaryOf, verdictOf } from "../load-summary.js";
import { passRateOf, trend } from "../../model/history.js";
import { nodeTitle, within } from "../../model/project.js";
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
  flaky,
  go,
  hasGroups,
  history,
  hOnlyFlaky,
  hQuery,
  hSort,
  isProblem,
  noteFor,
  notSelected,
  run,
  scenarioFailsRun,
  series,
} from "../state.js";
import { Disclosure, Ring } from "./bits.js";
import { Spark } from "./History.js";
import { Icon, StatusMark } from "./icons.js";
import { TrendCharts } from "./Trends.js";

/** A message with its numbers and quoted values blurred, so "total 3.00, expected 2.50" and "total 4.00, expected 2.50" are one cause. */
const blur = (message: string): string =>
  (message.split("\n")[0] ?? "")
    .replace(/\d+(\.\d+)?/g, "N")
    .replace(/"[^"]*"/g, '"…"')
    .slice(0, 90);

/** The scenarios the tag filter left out: a count, and their names only when asked. */
function LeftOut() {
  const left = notSelected.value;
  return (
    <Disclosure title={`${left.length} not selected by the tag filter`} cls="leftout">
      <ul>
        {left.map((each) => (
          <li key={`${each.uri}:${each.line ?? each.name}`}>
            {each.name} <span class="mono muted">{each.line ? `${each.uri}:${each.line}` : each.uri}</span>
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}

const openTree = (status?: Status): void => {
  fStatuses.value = status ? new Set([status]) : new Set();
  go("#/features");
};
/** The History tab, with its filters set as the link says. */
const openHistory = (sort: "problems" | "flaky", onlyFlaky: boolean): void => {
  hSort.value = sort;
  hOnlyFlaky.value = onlyFlaky;
  hQuery.value = "";
  go("#/history");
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
      {shown.map((scenario) => {
        const note = noteFor(scenario.key);
        const isNew = note?.startsWith("new") === true;
        return (
          <li key={scenario.key}>
            <a
              href={`#/s/${scenario.key}`}
              title={note ? `${scenario.name}: ${note}` : undefined}
            >
              {scenario.name}
              {note && !isNew && <span class="sr"> ({note})</span>}
            </a>
            {isNew && <span class="note new">{note}</span>}
          </li>
        );
      })}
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

export function RunProblems({ current }: { current: Run }) {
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

/** A small line over the runs, without axes: the shape of the pass rate, in percent. The charts have the numbers. */
function SparkLine({ values }: { values: readonly number[] }) {
  const w = 132;
  const h = 34;
  // Anchored at 100%, and at least 20 points tall: a pass rate that moves by a few points is a small move.
  const low = Math.min(80, ...values);
  const span = 100 - low;
  const at = values.map(
    (value, index) =>
      [
        (index / (values.length - 1)) * (w - 4) + 2,
        h - 3 - ((value - low) / span) * (h - 6),
      ] as const
  );
  const last = at[at.length - 1] as readonly [number, number];
  return (
    <svg
      class="sparkline"
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden="true"
    >
      <polyline
        points={at.map((point) => point.join(",")).join(" ")}
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linejoin="round"
        stroke-linecap="round"
      />
      <circle cx={last[0]} cy={last[1]} r="2.5" fill="currentColor" />
    </svg>
  );
}

/**
 * The groups the run covered, or the modules when the project has no groups: those with at least one
 * scenario in this run, read from the project listing the report was given. The first three names and a
 * count, and the rest one click away, so a run of thirty stays one line. Built without a project, there is
 * nothing to name, and no line.
 */
function RunScope({ current }: { current: Run }) {
  const [all, setAll] = useState(false);
  const scope = useMemo(() => {
    const nodes = current.nodes ?? [];
    const ran = (id: string): boolean =>
      current.scenarios.some((scenario) =>
        within(current.features[scenario.featureIdx]?.node, id)
      );
    const named = (kind: "group" | "module"): string[] =>
      nodes
        .filter((node) => node.kind === kind && ran(node.id))
        .map((node) => nodeTitle(node));
    const groups = named("group");
    return groups.length > 0 ? groups : named("module");
  }, [current]);
  if (scope.length === 0) {
    return null;
  }
  const max = 3;
  const more = scope.length - max;
  return (
    <p class="run-scope muted">
      In scope{more > 0 && ` (${scope.length})`}:{" "}
      {(all ? scope : scope.slice(0, max)).join(", ")}
      {more > 0 && (
        <>
          {" "}
          <button
            class="linkish"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all ? "fewer" : `+${more} more`}
          </button>
        </>
      )}
    </p>
  );
}

/** One quiet line about the load a run also carries: its verdict, and the way to it. */
function LoadLine({ current }: { current: Run }) {
  const record = loadSummaryOf(current);
  if (!record) {
    return null;
  }
  const verdict = verdictOf(record);
  return (
    <p class="run-scope muted load-line">
      <a href="#/x/load">Load: {verdict.label.toLowerCase()}</a>. {verdict.headline}
      {verdict.tone === "pass" && verdict.flagged > 0
        ? ` · ${plural(verdict.flagged, "scenario")} flagged`
        : ""}
    </p>
  );
}

export function Overview() {
  const current = run.value;
  if (!current) {
    return null;
  }
  const totals = current.totals;
  const total = current.scenarios.length;
  const points = history.value;
  const trends = useMemo(() => trend(points), [points]);
  // Asking for the trends (from the hero) opens their row; a new key opens it again after it was closed.
  const [trendsAsked, setTrendsAsked] = useState(0);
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
        // A held scenario with nothing else to say is named by how it ended.
        STATUS_LABEL[
          scenario.status === "held"
            ? scenario.outcome?.status ?? scenario.status
            : scenario.status
        ];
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
  // Scenarios that passed this time and flip between pass and fail over the runs.
  const flakyPassed = useMemo(
    () =>
      current.scenarios.filter(
        (scenario) =>
          scenario.status === "passed" &&
          flaky.value.get(scenario.key)?.flaky === true
      ),
    [current, points]
  );
  const flakyCount = useMemo(
    () =>
      current.scenarios.filter(
        (scenario) => flaky.value.get(scenario.key)?.flaky === true
      ).length,
    [current, points]
  );
  const showTrends = (): void => {
    setTrendsAsked((asked) => asked + 1);
    setTimeout(
      () =>
        document.getElementById("trends-row")?.scrollIntoView({
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "auto"
            : "smooth",
        }),
      30
    );
  };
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
  const heldCount = totals.held;
  const outcome: Status = !current.finished
    ? "unknown"
    : green
    ? "passed"
    : failing.length
    ? worstOf(failing)
    : "failed";
  const title = !current.finished
    ? `${plural(total, "scenario")} so far`
    : total === 0 && notSelected.value.length > 0
    ? "No scenario was selected"
    : green
    ? heldCount
      ? `${totals.passed} of ${plural(total, "scenario")} passed`
      : notRun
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
    [
      "Autometa",
      [current.meta.implementation, current.meta.cli && `cli ${current.meta.cli}`]
        .filter(Boolean)
        .join(", "),
    ],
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
          <RunScope current={current} />
          <LoadLine current={current} />
          {green ? (
            <>
              <p class="reassure">Nothing needs your attention.</p>
              {heldCount > 0 && (
                <p class="reassure-note">
                  {heldCount} held:{" "}
                  {heldCount === 1 ? "it does" : "they do"} not fail the run.
                  <button class="linkish" onClick={() => openTree("held")}>
                    Review held scenarios
                  </button>
                </p>
              )}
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
              {flakyPassed.length > 0 && (
                <p class="reassure-note">
                  <span class="flk">
                    <Icon name="flaky" size={14} />
                  </span>
                  {plural(flakyPassed.length, "scenario")} passed
                  {points.length === 1
                    ? ", but only after a failed attempt."
                    : ` but ${flakyPassed.length === 1 ? "has" : "have"} flipped between pass and fail over the last ${points.length} runs.`}
                  <button
                    class="linkish"
                    onClick={() => openHistory("flaky", true)}
                  >
                    Review flaky scenarios
                  </button>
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
              {flakyCount > 0 && (
                <button
                  class="linkish cnt"
                  onClick={() => openHistory("flaky", true)}
                >
                  <span class="flk">
                    <Icon name="flaky" size={12} />
                  </span>
                  {flakyCount} flaky
                </button>
              )}
              {setupFailures > 0 && (
                <span class="cnt">
                  <StatusMark status="failed" size={12} label={false} />
                  {plural(setupFailures, "failure")} before any scenario
                </span>
              )}
            </p>
          )}
          {notSelected.value.length > 0 && <LeftOut />}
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
                    <span class="gname">{nodeTitle(group)}</span>
                  ) : (
                    <button class="linkish" onClick={() => openNode(group.id)}>
                      {nodeTitle(group)}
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
        {!green && points.length > 1 && (
          <button class="hero-trend" onClick={showTrends}>
            <SparkLine values={trends.passRate} />
            <span>
              Pass rate, last {points.length} runs
              <span class="sr">
                , now {passRateOf(totals).toFixed(1).replace(/\.0$/, "")}
                %. Opens the trend charts.
              </span>
            </span>
          </button>
        )}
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
                          nodeTitle(group)
                        ) : (
                          <a href={`#/f/n:${group.id}`}>{nodeTitle(group)}</a>
                        )}
                      </p>
                      {modules
                        .filter((entry) => entry.bad.length)
                        .map(({ module, bad: moduleBad }) => (
                          <div key={module.id} class="modline">
                            <span class="note">
                              Module{" "}
                              <a href={`#/f/n:${module.id}`}>{nodeTitle(module)}</a>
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
                              {nodeTitle(entry.group)}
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
          {flakyPassed.length > 0 && (
            <Disclosure
              cls="flaky-group"
              title={
                <>
                  <span class="flk">
                    <Icon name="flaky" size={14} />
                  </span>
                  Flaky lately
                </>
              }
              summary={`${plural(
                flakyPassed.length,
                "scenario"
              )} passed this time but flip between pass and fail`}
            >
              <ul class="sclinks wide">
                {flakyPassed.map((scenario) => {
                  const found = flaky.value.get(scenario.key);
                  return (
                    <li key={scenario.key}>
                      <a href={`#/s/${scenario.key}`}>{scenario.name}</a>
                      <span class="note">
                        {found?.flips} flips in {found?.runs} runs
                      </span>
                      <Spark
                        codes={series.value.get(scenario.key)?.codes ?? ""}
                        max={15}
                      />
                    </li>
                  );
                })}
              </ul>
            </Disclosure>
          )}
        </section>
      )}

      <section class="about" id="about" aria-labelledby="about-title">
        <h2 id="about-title" class="quiet-h">
          About this run
        </h2>
        {points.length > 0 && (
          <div id="trends-row">
            <Disclosure
              key={trendsAsked}
              title="Trends"
              open={trendsAsked > 0}
              summary={
                points.length > 1
                  ? `${points.length} runs, ${fmtSpan(
                      (points[0] as { at: number }).at,
                      (points[points.length - 1] as { at: number }).at
                    )}`
                  : "appears after the second run"
              }
            >
              {points.length > 1 ? (
                <TrendCharts points={points} />
              ) : (
                <p class="empty">
                  This is the first run in the history. The charts appear when
                  there are two.
                </p>
              )}
            </Disclosure>
          </div>
        )}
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
          summary={`${stepCount} steps · ${current.stepTotals.failed} failed${
            current.stepTotals.held ? `, ${current.stepTotals.held} held` : ""
          }`}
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
