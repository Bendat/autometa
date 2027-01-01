import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";

import { fmtDate, fmtMs, firstLine, STATUS_LABEL } from "../format.js";
import {
  type Attachment,
  type FeatureInfo,
  type HookRes,
  type Scenario,
  type Status,
  type StepDef,
  type StepRes,
  type TreeNode,
} from "../../model/types.js";
import {
  byKey,
  config,
  featureOf,
  fTags,
  isProblem,
  run,
  stepDefs,
  showFilteredTree,
} from "../state.js";
import { hookKeywordOf } from "../../model/hooks.js";
import { summarizeNode } from "../../model/summary.js";
import { stepMessage } from "../failure-text.js";
import { Attachments, assertionRows } from "./Attachments.js";
import {
  Disclosure,
  GherkinTable,
  StatusBadge,
  StepText,
  toneOf,
  allHeld,
} from "./bits.js";
import { HistoryLine } from "./History.js";
import { Icon, StatusMark } from "./icons.js";
import { Marks } from "./Marks.js";
import {
  featureContext,
  panelTabs,
  scenarioContext,
  Tabbed,
} from "./Panels.js";

const copyText = (text: string): void =>
  void navigator.clipboard?.writeText(text);

const sourceHref = (uri?: string, line?: number): string | undefined => {
  const template = config.value.sourceUrl;
  if (!template || !uri) {
    return undefined;
  }
  return template
    .replace("{commit}", run.value?.meta.ci?.revision ?? "main")
    .replace("{path}", uri)
    .replace("{line}", String(line ?? 1));
};

export function SourceRef({
  uri,
  line,
  short,
}: {
  uri?: string | undefined;
  line?: number | undefined;
  short?: boolean;
}) {
  if (!uri) {
    return null;
  }
  const href = sourceHref(uri, line);
  const full = line === undefined ? uri : `${uri}:${line}`;
  const text = short
    ? `${uri.split("/").pop()}${line === undefined ? "" : `:${line}`}`
    : full;
  return href ? (
    <a
      class="src"
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      title={full}
    >
      {text}
    </a>
  ) : (
    <code class="src" title={full}>
      {text}
    </code>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  const copy = (): void => {
    copyText(text);
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  };
  return (
    <button class="btn ghost" onClick={copy} aria-live="polite">
      <Icon name="copy" size={14} />
      {done ? "Copied" : label}
    </button>
  );
}

const broke = (status: Status): boolean =>
  status !== "passed" && status !== "skipped" && status !== "unknown";

/**
 * A step's row: its mark, keyword and words, what sits under them, and a figure at the end. The functional report's
 * steps and the Load panel's are both this row.
 */
export function StepFrame({
  id,
  cls,
  label,
  mark,
  keyword,
  line,
  under,
  end,
}: {
  id?: string | undefined;
  cls: string;
  label: string;
  mark: ComponentChildren;
  keyword: string;
  line: ComponentChildren;
  under?: ComponentChildren;
  end: ComponentChildren;
}) {
  return (
    <div id={id} class={`step ${cls}`} role="listitem" aria-label={label}>
      {mark}
      <div class="step-main">
        <div class="step-line">
          <span class="kwd">{keyword}</span> {line}
        </div>
        {under && <div class="under">{under}</div>}
      </div>
      <span class="dur">{end}</span>
    </div>
  );
}

function StepRow({
  step,
  notRun,
  attachments,
  definition,
}: {
  step: StepRes;
  notRun: boolean;
  attachments: Record<string, Attachment>;
  definition: StepDef | undefined;
}) {
  const rows = assertionRows(step.attachments, attachments);
  const said = step.error && stepMessage(step.error.message, rows);
  const wrong = broke(step.status);
  const label = notRun ? "Not run" : STATUS_LABEL[step.status];
  const hasUnder =
    !!step.dataTable || !!step.docString || !!step.error || step.attachments.length > 0;
  return (
    <StepFrame
      cls={`st-${step.status} ${wrong ? "broke" : ""} ${notRun ? "notrun" : ""}`}
      label={`${label}: ${step.keyword}${step.text}`}
      mark={
        <StatusMark
          status={notRun ? "unknown" : step.status}
          size={16}
          label={false}
        />
      }
      keyword={step.keyword.trim()}
      line={
        <>
          <StepText
            text={step.text}
            expression={definition?.expression}
            type={definition?.type}
          />
          {notRun && <span class="nr">not run</span>}
          {definition?.uri && (
            <span class="def">
              defined at{" "}
              <SourceRef uri={definition.uri} line={definition.line} short />
            </span>
          )}
        </>
      }
      under={
        hasUnder && (
          <>
            {step.dataTable && <GherkinTable rows={step.dataTable} />}
            {step.docString && (
              <pre class="ds">
                <span class="fence">{`"""${
                  step.docString.mediaType ?? ""
                }`}</span>
                {"\n"}
                {step.docString.content}
                {"\n"}
                <span class="fence">{`"""`}</span>
              </pre>
            )}
            {step.error && (
              <>
                <pre class="err" role="alert" tabIndex={0}>
                  {said}
                </pre>
                {step.error.stack && (
                  <Disclosure cls="mini" title="Stack trace">
                    <pre class="mono err stack">
                      {stepMessage(step.error.stack, rows, step.error.message)}
                    </pre>
                  </Disclosure>
                )}
              </>
            )}
            <Attachments ids={step.attachments} attachments={attachments} broke={wrong} said={said} />
          </>
        )
      }
      end={
        step.status === "skipped" || step.status === "unknown"
          ? ""
          : fmtMs(step.durationMs)
      }
    />
  );
}

/** A hook's keyword: its kind's when the run recorded it, else `Before` or `After`, else none (its name is its label). */
const keywordOf = (hook: HookRes): string | undefined => {
  if (hook.hook !== undefined) return hookKeywordOf(hook.hook);
  if (hook.type === undefined) return undefined;
  return hook.type === "before" ? "Before" : "After";
};

function HookRow({ hook, attachments }: { hook: HookRes; attachments: Record<string, Attachment> }) {
  const wrong = hook.status !== "passed";
  const keyword = keywordOf(hook);
  const said =
    hook.error &&
    stepMessage(
      hook.error.message,
      assertionRows(hook.attachments, attachments)
    );
  return (
    <div
      class={`step hook st-${hook.status} ${wrong ? "broke" : ""}`}
      role="listitem"
      aria-label={`${STATUS_LABEL[hook.status]}: ${
        keyword === undefined ? "Hook" : `${keyword} hook`
      } ${hook.name}`}
    >
      <StatusMark status={hook.status} size={16} label={false} />
      <div class="step-main">
        <div class="step-line">
          {keyword !== undefined && (
            <>
              <span class="kwd">{keyword}</span>{" "}
            </>
          )}
          {hook.name}
          {hook.source && (
            <span class="def">
              <SourceRef uri={hook.source.uri} line={hook.source.line} short />
            </span>
          )}
        </div>
        {(hook.error || hook.attachments.length > 0) && (
          <div class="under">
            {hook.error && (
              <pre class="err" tabIndex={0}>
                {said}
              </pre>
            )}
            <Attachments ids={hook.attachments} attachments={attachments} broke={wrong} said={said} />
          </div>
        )}
      </div>
      <span class="dur">{fmtMs(hook.durationMs)}</span>
    </div>
  );
}

const sumMs = (items: readonly { durationMs: number }[]): number =>
  items.reduce((total, item) => total + item.durationMs, 0);

function tally(items: readonly { status: Status }[], noun: string): string {
  const bad = items.filter((item) => item.status !== "passed");
  const count = (n: number): string => `${n} ${noun}${n === 1 ? "" : "s"}`;
  if (bad.length === 0) {
    return `${count(items.length)} passed`;
  }
  return `${bad.length} of ${count(items.length)} ${
    bad.every((item) => item.status === "skipped") ? "not run" : "did not pass"
  }`;
}

/** Hooks and Background collapse to one line each; they open by themselves when something in them broke. */
function Group({
  title,
  items,
  noun,
  children,
}: {
  title: string;
  items: readonly { status: Status; durationMs: number }[];
  noun: string;
  children: ComponentChildren;
}) {
  const wrong = items.find((item) => broke(item.status));
  return (
    <Disclosure
      cls={`grp ${wrong ? "grp-bad" : ""}`}
      open={!!wrong}
      title={
        <>
          <StatusMark
            status={wrong ? wrong.status : "passed"}
            size={14}
            label={false}
          />
          {title}
        </>
      }
      summary={
        <>
          {tally(items, noun)}{" "}
          <span class="num">{fmtMs(sumMs(items))}</span>
        </>
      }
    >
      <div role="list" aria-label={title}>
        {children}
      </div>
    </Disclosure>
  );
}

/**
 * The steps of one run of a scenario, as the scenario view lists them: its Before hooks and Background folded, its own
 * steps, its After hooks, then whatever `children` add. A load's example draws its steps with this too.
 */
export function ScenarioSteps({
  keyword,
  steps,
  hooks,
  attachments,
  definitionOf,
  children,
}: {
  keyword: string;
  steps: readonly StepRes[];
  hooks: readonly HookRes[];
  attachments: Record<string, Attachment>;
  definitionOf: (step: StepRes) => StepDef | undefined;
  children?: ComponentChildren;
}) {
  const background = steps.filter((step) => step.isBackground);
  const body = steps.filter((step) => !step.isBackground);
  const befores = hooks.filter((hook) => hook.type === "before");
  const afters = hooks.filter((hook) => hook.type === "after");
  // Hooks nothing recorded says the kind of: shown after the steps, under their label, claiming neither.
  const unplaced = hooks.filter((hook) => hook.type === undefined);
  const brokeAt = steps.findIndex((step) => broke(step.status));
  const notRun = (step: StepRes): boolean =>
    brokeAt >= 0 &&
    steps.indexOf(step) > brokeAt &&
    (step.status === "skipped" || step.status === "unknown");
  const row = (step: StepRes) => (
    <StepRow key={step.id} step={step} notRun={notRun(step)} attachments={attachments} definition={definitionOf(step)} />
  );
  const hookRow = (hook: HookRes) => <HookRow key={hook.id} hook={hook} attachments={attachments} />;
  return (
    <div class="steps">
      {befores.length > 0 && (
        <Group title="Before hooks" items={befores} noun="hook">
          {befores.map(hookRow)}
        </Group>
      )}
      {background.length > 0 && (
        <Group title="Background" items={background} noun="step">
          {background.map(row)}
        </Group>
      )}
      {(background.length > 0 || befores.length > 0) && (
        <h3 class="steps-h">{keyword === "Scenario Outline" ? "Example" : "Scenario"}</h3>
      )}
      <div role="list" aria-label="Steps">
        {body.map(row)}
      </div>
      {afters.length > 0 && (
        <Group title="After hooks" items={afters} noun="hook">
          {afters.map(hookRow)}
        </Group>
      )}
      {unplaced.length > 0 && (
        <Group title="Hooks" items={unplaced} noun="hook">
          {unplaced.map(hookRow)}
        </Group>
      )}
      {children}
    </div>
  );
}

const SKIP_REASONS: Record<string, string> = {
  "tag-filter": "Its tags did not match the tag filter of this run.",
  "skip-tag": "It carries a tag that skips scenarios.",
  "skip-mode": "The run was in skip mode.",
  "no-steps": "It has no steps of its own.",
};

const NO_VERDICT: Record<string, { head: string; text: string }> = {
  inconclusive: {
    head: "Ended with no verdict: inconclusive",
    text: "The evidence does not decide: a judge abstained.",
  },
  "judge-error": {
    head: "Ended with no verdict: the judge failed",
    text: "The grader failed, not the subject: the judge was down, or answered nonsense.",
  },
  "budget-exceeded": {
    head: "Ended with no verdict: out of budget",
    text: "A cost, token or time budget ran out before there was an answer.",
  },
};

/** What a non-passing scenario says about itself, in sentences (a soft summary, DESIGN.md 7). */
function Why({ scenario }: { scenario: Scenario }) {
  const current = run.value;
  if (!current) {
    return null;
  }
  const status = scenario.status;
  const step =
    scenario.steps.find((candidate) => candidate.status === "failed") ??
    scenario.steps.find((candidate) => broke(candidate.status));
  const definition = step?.stepDefId
    ? stepDefs.value.get(step.stepDefId)
    : undefined;
  const reason = scenario.outcome?.reason;
  const held = status === "held";
  // A held scenario still says how it ended: its record has the status the entry held.
  const ended = held ? scenario.outcome?.status ?? "failed" : status;
  const verdict = NO_VERDICT[ended];
  const head = held
    ? "Held by quarantine"
    : verdict?.head ??
      (status === "pending"
      ? "This scenario is pending"
        : status === "skipped"
        ? "This scenario was skipped"
        : "Why this failed");
  const copy = [
    `${STATUS_LABEL[status]}: ${scenario.name} (${scenario.uri}:${scenario.line})`,
    step ? `${step.keyword.trim()} ${step.text}` : "",
    scenario.error?.message ?? reason ?? "",
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <section class={`why w-${status}`} aria-label={head}>
      <div class="why-head">
        <h3>{head}</h3>
        {ended === "failed" && (
          <CopyButton text={copy} label="Copy the failure" />
        )}
      </div>
      {held && (
        <p>
          {verdict ? "It ended with no verdict" : "It failed"}, and a quarantine
          entry holds it. The run did not fail for it.
        </p>
      )}
      {verdict && (
        <p>
          {held
            ? `${verdict.head}. ${verdict.text}`
            : `${verdict.text} The run fails for it, but it is not counted as failed.`}
        </p>
      )}
      {status === "skipped" && (
        <p>
          {reason && SKIP_REASONS[reason]
            ? SKIP_REASONS[reason]
            : reason
            ? `A step skipped it: ${reason}`
            : "A step skipped it."}
        </p>
      )}
      {status === "pending" && (
        <p>
          {reason ? (
            <>
              It says <span class="q">{reason}</span>
            </>
          ) : (
            "A step is marked pending."
          )}
        </p>
      )}
      {reason && verdict && (
        <p>
          The reason given: <span class="q">{reason}</span>
        </p>
      )}
      {step && (status === "failed" || held || verdict) && (
        <p>
          The step{" "}
          <span class="q">
            {step.keyword.trim()} {step.text}
          </span>{" "}
          {definition?.uri ? (
            <>
              is defined at{" "}
              <SourceRef uri={definition.uri} line={definition.line} /> as{" "}
              <code>{definition.expression}</code>.
            </>
          ) : (
            "has no source location in the stream."
          )}
        </p>
      )}
      {scenario.error && !verdict && (
        <p>
          It failed with{" "}
          <code class="errline">{firstLine(scenario.error.message, 300)}</code>
        </p>
      )}
      <HistoryLine scenario={scenario} />
    </section>
  );
}

/**
 * A repeated scenario says how its repetitions ended, and which one the page shows: the first that did not pass, or
 * the last when every one passed.
 */
function repetitionRows(scenario: Scenario): [string, ComponentChildren][] {
  const mark = scenario.marks.find((candidate) => candidate.kind === "repeated");
  if (mark?.kind !== "repeated") {
    return [];
  }
  const ended = mark.failed + mark.other;
  if (mark.incomplete) {
    const ran = mark.passed + ended;
    return [["Repetitions", `${ran} of ${mark.of} ran: the run stopped before the rest, so there is no final verdict`]];
  }
  return [
    [
      "Repetitions",
      `${ended === 0 ? `${mark.passed} of ${mark.of} passed` : `${ended} of ${mark.of} failed`}; the steps are those of ${
        ended === 0 ? "the last one" : "the first one that did not pass"
      }`,
    ],
  ];
}

function DetailsTab({ scenario }: { scenario: Scenario }) {
  const template = (kind: string): string | undefined =>
    kind === "issue" ? config.value.issueUrl : config.value.tmsUrl;
  const rows: [string, ComponentChildren][] = [
    ["Source", <SourceRef uri={scenario.uri} line={scenario.line} />],
    ["Started", fmtDate(scenario.startedAt)],
    ["Duration", fmtMs(scenario.durationMs)],
    ["Attempt", String(scenario.attempt + 1)],
    ...repetitionRows(scenario),
    ...Object.entries(scenario.labels).map(
      ([kind, value]): [string, ComponentChildren] => [
        `${kind[0]?.toUpperCase() ?? ""}${kind.slice(1)}`,
        value,
      ]
    ),
    ...scenario.links.map((link): [string, ComponentChildren] => {
      const url = template(link.kind)?.replace("{}", link.id);
      return [
        link.kind === "tms"
          ? "Test case"
          : `${link.kind[0]?.toUpperCase() ?? ""}${link.kind.slice(1)}`,
        url ? (
          <a href={url} target="_blank" rel="noreferrer noopener">
            {link.id}
          </a>
        ) : (
          link.id
        ),
      ];
    }),
    [
      "Tags",
      scenario.tags.length ? (
        <span class="tags">
          {scenario.tags.map((tag) => (
            <button
              class="tagc"
              key={tag}
              onClick={() => {
                    fTags.value = new Set([tag]);
                    showFilteredTree();
                  }}
              title="Filter the tree by this tag"
            >
              {tag}
            </button>
          ))}
        </span>
      ) : (
        <span class="muted">none</span>
      ),
    ],
    ["Scenario key", <code>{scenario.key}</code>],
  ];
  return (
    <table class="t kvt">
      <tbody>
        {rows.map(([name, value]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            <td>{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ScenarioView({ keyId }: { keyId: string }) {
  const scenario = byKey.value.get(keyId);
  const current = run.value;
  if (!scenario || !current) {
    return (
      <div class="empty">
        Scenario not found in this run. It may be new or renamed; identity is
        the feature path plus the scenario name.
      </div>
    );
  }
  const feature = featureOf(scenario);
  const template = (kind: string): string | undefined =>
    kind === "issue" ? config.value.issueUrl : config.value.tmsUrl;
  const status = scenario.done ? scenario.status : "unknown";
  return (
    <article aria-labelledby="sc-title" class="scn">
      <p class="crumbs">
        <span class="kw-in">
          {scenario.keyword === "Scenario Outline"
            ? "Example"
            : scenario.keyword}{" "}
          in
        </span>
        <span>{feature?.name}</span>
        {scenario.ruleName && <span>Rule: {scenario.ruleName}</span>}
        {scenario.outlineName && <span>{scenario.outlineName}</span>}
        {scenario.examplesName && (
          <span>Examples: {scenario.examplesName}</span>
        )}
      </p>
      <h2 id="sc-title">{scenario.name}</h2>
      <p class="meta">
        <StatusBadge status={status} />
        <span class="num">{fmtMs(scenario.durationMs)}</span>
        <SourceRef uri={scenario.uri} line={scenario.line} />
        <Marks scenario={scenario} />
        {scenario.links.map((link) => {
          const url = template(link.kind)?.replace("{}", link.id);
          return url ? (
            <a
              key={link.kind + link.id}
              href={url}
              target="_blank"
              rel="noreferrer noopener"
              title={link.kind === "tms" ? "Test case" : "Issue"}
            >
              {link.id} <Icon name="external" size={12} />
            </a>
          ) : (
            <span key={link.kind + link.id}>{link.id}</span>
          );
        })}
      </p>
      {!isProblem(scenario) && <HistoryLine scenario={scenario} />}
      {scenario.params && (
        <dl class="params" aria-label="Examples row">
          {Object.entries(scenario.params).map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <Tabbed
        label="Scenario sections"
        tabs={[
          {
            id: "steps",
            title: "Steps",
            body: () => (
              <>
            {scenario.done &&
              (isProblem(scenario) || scenario.status === "skipped") && (
                <Why scenario={scenario} />
              )}
            <ScenarioSteps
              keyword={scenario.keyword}
              steps={scenario.steps}
              hooks={scenario.hooks}
              attachments={current.attachments}
              definitionOf={(step) => (step.stepDefId ? stepDefs.value.get(step.stepDefId) : undefined)}
            >
              {scenario.attachments.length > 0 && (
                <Disclosure
                  cls="grp"
                  title="Attachments"
                  summary={`${scenario.attachments.length}`}
                >
                  <Attachments
                    ids={scenario.attachments}
                    attachments={current.attachments}
                  />
                </Disclosure>
              )}
            </ScenarioSteps>
              </>
            ),
          },
          {
            id: "details",
            title: "Details",
            body: () => <DetailsTab scenario={scenario} />,
          },
          ...(feature
            ? panelTabs(
                "scenario",
                scenarioContext(current, feature, scenario),
                scenario.key
              )
            : []),
        ]}
      />
    </article>
  );
}

export function NotPassing({ list }: { list: readonly Scenario[] }) {
  return (
    <>
      <h3>Not passing</h3>
      <ul class="causes">
        {list.slice(0, 50).map((scenario) => (
          <li key={scenario.key} class="cause">
            <StatusMark status={scenario.status} />
            <div class="cause-main">
              <p class="cause-msg">
                <a href={`#/s/${scenario.key}`}>{scenario.name}</a>
              </p>
              {(scenario.error ?? scenario.outcome?.reason) && (
                <p class="muted small mono">
                  {firstLine(
                    scenario.error?.message ?? scenario.outcome?.reason ?? ""
                  )}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** A feature, a rule, an outline or an Examples block: what is not passing in it, and its Background. */
export function FeatureView({ id }: { id: string }) {
  const current = run.value;
  if (!current) {
    return null;
  }
  const find = (node: TreeNode): TreeNode | undefined =>
    node.id === id ? node : node.children.map(find).find(Boolean);
  let feature: FeatureInfo | undefined;
  let node: TreeNode | undefined;
  for (const candidate of current.features) {
    node = find(candidate.tree);
    if (node) {
      feature = candidate;
      break;
    }
  }
  if (!node || !feature) {
    return <div class="empty">Select a feature or scenario.</div>;
  }
  // Told from what ran: scenarios the run never started are not passed scenarios.
  const summary = summarizeNode(current, feature, node);
  const bad = summary.notPassing;
  const total = summary.total;
  return (
    <article class="scn" aria-labelledby="ft-title">
      <p class="crumbs">
        <span class="kw-in">{node.keyword} in</span>
        <span class="mono">{feature.uri}</span>
      </p>
      <h2 id="ft-title">{node.name}</h2>
      <p class="meta">
        {summary.green ? (
          <span class="stat t-passed">
            <StatusMark status="passed" size={14} label={false} />
            All {total} scenarios passed
          </span>
        ) : (
          <>
            {bad.length > 0 && (
              <span class={`stat t-${toneOf(bad)}`}>
                <StatusMark status={toneOf(bad)} size={14} label={false} />
                {bad.length} of {total} scenarios{" "}
                {allHeld(bad) ? "held" : "not passing"}
              </span>
            )}
            {summary.notRun > 0 && (
              <span class="stat t-unknown">
                <StatusMark status="unknown" size={14} label={false} />
                {summary.failures.length > 0
                  ? `${summary.notRun} of ${total} scenarios did not run: the feature failed before any started`
                  : `${summary.notRun} of ${total} scenarios did not run`}
              </span>
            )}
          </>
        )}
        {node.tags.length > 0 && (
          <span class="tags">
            {node.tags.map((tag) => (
              <button
                class="tagc"
                key={tag}
                onClick={() => {
                    fTags.value = new Set([tag]);
                    showFilteredTree();
                  }}
                title="Filter the tree by this tag"
              >
                {tag}
              </button>
            ))}
          </span>
        )}
      </p>
      {node.description && <p class="desc">{node.description}</p>}
      <Tabbed
        label="Feature sections"
        tabs={[
          {
            id: "summary",
            title: "Summary",
            body: () => (
              <div class="feature-body">
        {summary.failures.map((failure) => (
          <div class="why w-failed" role="alert" key={failure.id}>
            <h3>The feature failed before it ran</h3>
            <p>
              {failure.code ? `${failure.code}: ` : ""}
              {firstLine(failure.message ?? "The feature did not start", 400)}
            </p>
          </div>
        ))}
        {bad.length > 0 && <NotPassing list={bad} />}
        {node.background && (
          <Disclosure
            cls="grp"
            title={`Background${
              node.background.name ? `: ${node.background.name}` : ""
            }`}
            summary={`${node.background.steps.length} steps`}
          >
            <div class="bgsteps">
              {node.background.steps.map((step, at) => (
                <div key={at} class="step-line">
                  <span class="kwd">{step.keyword.trim()}</span>{" "}
                  <StepText text={step.text} />
                </div>
              ))}
            </div>
          </Disclosure>
        )}
        {summary.green && (
          <p class="muted">
            Nothing here needs attention. Open a scenario in the tree to see its
            steps.
          </p>
        )}
                    </div>
            ),
          },
          ...(node.kind === "feature"
            ? panelTabs(
                "feature",
                featureContext(
                  current,
                  feature,
                  current.scenarios.filter(
                    (scenario) => scenario.featureIdx === feature.idx
                  )
                ),
                id
              )
            : []),
        ]}
      />
    </article>
  );
}
