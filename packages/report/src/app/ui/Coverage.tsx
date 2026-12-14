// The Coverage tab: what `autometa coverage openapi` measured, read from its `<spec>.coverage.json`.
// The report counts nothing here. Every figure, every status and every finding is a field of the
// document; the tab only lays them out. Ported from the design spike's API coverage tab, which read
// a richer document (seven dimensions of conditions, a "next tests" list, a map): the real document
// (version 1) measures operations and declared statuses, so the map is an operation table, "what to
// write next" is the list of what the document marks not covered, and a finding names its scenarios
// where the spike's operations did.
import { computed } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";

import type {
  CoverageDoc,
  CoverageFinding,
  CoverageMeasure,
  OperationCoverage,
  ScenarioRef,
} from "../../model/coverage.js";
import type { NodeInfo, Scenario } from "../../model/types.js";
import { plural } from "../format.js";
import { coverage, go, run } from "../state.js";
import { Disclosure } from "./bits.js";
import { Icon, StatusMark } from "./icons.js";

const reducedMotion = (): boolean =>
  matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Scenarios of the run by feature file and name, so a finding's scenario links to its page. */
const scenarioIndex = computed(() => {
  const index = new Map<string, string[]>();
  for (const scenario of run.value?.scenarios ?? []) {
    const id = `${scenario.uri}\u0000${scenario.name}`;
    index.set(id, [...(index.get(id) ?? []), scenario.key]);
  }
  return index;
});

const keysOf = (ref: ScenarioRef): string[] =>
  scenarioIndex.value.get(`${ref.uri ?? ""}\u0000${ref.name}`) ?? [];

const percent = (measure: CoverageMeasure): string =>
  measure.percent === null ? "no figure" : `${measure.percent}%`;

const Sig = ({ method, path }: { method: string; path: string }) => (
  <>
    <span class="method">{method}</span> <code class="plain">{path}</code>
  </>
);

/** Scenario names a finding gives, as links to the run's scenarios; a few, then "+n more". */
function Scenarios({
  refs,
  max = 2,
}: {
  refs: readonly ScenarioRef[];
  max?: number;
}) {
  const [all, setAll] = useState(false);
  if (refs.length === 0) {
    return null;
  }
  const shown = all ? refs : refs.slice(0, max);
  return (
    <span class="cv-sc">
      {shown.map((ref, at) => {
        const [key] = keysOf(ref);
        return (
          <span key={`${ref.uri}|${ref.name}`}>
            {at > 0 && <span class="muted">, </span>}
            {key ? (
              <a href={`#/s/${key}`}>{ref.name}</a>
            ) : (
              <span>{ref.name}</span>
            )}
          </span>
        );
      })}
      {refs.length > max && (
        <button
          class="linkish"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "fewer" : `+${refs.length - max} more`}
        </button>
      )}
    </span>
  );
}

/** A ring of `covered` against `total`, with a short text in the middle. */
function Donut({
  covered,
  total,
  size = 96,
  label,
  children,
}: {
  covered: number;
  total: number;
  size?: number;
  label: string;
  children: string;
}) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const length = total ? (circumference * covered) / total : 0;
  return (
    <svg
      class="ring cv-ring"
      width={size}
      height={size}
      viewBox="0 0 100 100"
      role="img"
      aria-label={label}
    >
      <circle
        cx="50"
        cy="50"
        r={radius}
        fill="none"
        class="cv-track"
        stroke-width="5"
      />
      {length > 0 && (
        <circle
          cx="50"
          cy="50"
          r={radius}
          fill="none"
          class="cv-seen"
          stroke-width="5"
          stroke-linecap={covered === total ? "butt" : "round"}
          stroke-dasharray={`${length} ${circumference}`}
          transform="rotate(-90 50 50)"
        />
      )}
      <text
        x="50"
        y="50"
        text-anchor="middle"
        dominant-baseline="central"
        class={size > 70 ? "ring-txt" : "ring-txt cv-small"}
      >
        {children}
      </text>
    </svg>
  );
}

// ---- the gate, as the document carries it -------------------------------------------------------------

function Gate({ doc }: { doc: CoverageDoc }) {
  const gate = doc.gate;
  if (!gate) {
    return null;
  }
  const thresholds = (["operations", "statuses"] as const).flatMap((measure) =>
    gate.thresholds[measure] === undefined
      ? []
      : [`${measure} at least ${gate.thresholds[measure]}%`]
  );
  const rules = [...thresholds, ...gate.failOn.map((kind) => `no ${kind}`)];
  return (
    <div class={`cv-gate ${gate.passed ? "ok" : "bad"}`}>
      <p class="cv-gate-h">
        <StatusMark
          status={gate.passed ? "passed" : "failed"}
          size={16}
          label={false}
        />
        <b>{gate.passed ? "The gate passed" : "The gate failed"}</b>
        {rules.length > 0 && (
          <span class="muted"> · it asked for {rules.join(", ")}</span>
        )}
      </p>
      {gate.failures.length > 0 && (
        <ul class="cv-gate-list">
          {gate.failures.map((failure) => (
            <li key={failure}>{failure}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- hero: two rings, and what the document says is not covered ---------------------------------------

/** What the document marks not covered: operations never called, and declared statuses never seen. */
function gapsOf(doc: CoverageDoc): { op: OperationCoverage; text: string }[] {
  return doc.operations.flatMap((op) => {
    if (op.state === "not-hit") {
      return [{ op, text: "never called" }];
    }
    const unseen = op.statuses.filter((status) => !status.covered);
    return unseen.length
      ? [
          {
            op,
            text: `${unseen
              .map((status) => status.status)
              .join(", ")} not seen`,
          },
        ]
      : [];
  });
}

function Hero({
  doc,
  findings,
  onOpen,
}: {
  doc: CoverageDoc;
  findings: number;
  onOpen: (op: OperationCoverage) => void;
}) {
  const [all, setAll] = useState(false);
  const { operations, statuses } = doc.measures;
  const never = doc.operations.filter((op) => op.state === "not-hit");
  const gaps = gapsOf(doc);
  const shown = all ? gaps : gaps.slice(0, 5);
  return (
    <div class="cv-hero">
      <div class="cv-rings">
        <Donut
          covered={operations.covered}
          total={operations.total}
          label={`${operations.covered} of ${operations.total} operations called`}
        >
          {`${operations.covered}/${operations.total}`}
        </Donut>
        <div class="cv-hero-txt">
          <h3 class="cv-h">
            {operations.covered} of {plural(operations.total, "operation")}{" "}
            called
            <span class="count"> · {percent(operations)}</span>
          </h3>
          {never.length === 0 && (
            <p class="cv-sub">
              {operations.total
                ? "Every operation was called."
                : "The spec declares no operations."}
            </p>
          )}
          <div class="cv-cond">
            <Donut
              size={56}
              covered={statuses.covered}
              total={statuses.total}
              label={`${statuses.covered} of ${statuses.total} declared statuses seen`}
            >
              {statuses.percent === null
                ? "–"
                : `${Math.round(statuses.percent)}%`}
            </Donut>
            <ul class="cv-legend">
              <li>
                <i class="k cv-seen-bg" aria-hidden="true" />
                <b>{statuses.covered}</b> of {statuses.total} declared statuses
                seen
              </li>
              <li>
                <i class="k cv-none-bg" aria-hidden="true" />
                <b>{statuses.total - statuses.covered}</b> not seen
              </li>
              {findings > 0 && (
                <li>
                  <i class="k cv-warn-bg" aria-hidden="true" />
                  <a
                    href="#cv-findings"
                    onClick={(event) => {
                      event.preventDefault();
                      (event.currentTarget as HTMLElement)
                        .closest(".cv-spec")
                        ?.querySelector(".cv-findings")
                        ?.scrollIntoView({
                          behavior: reducedMotion() ? "auto" : "smooth",
                        });
                    }}
                  >
                    <b>{findings}</b> seen but not in the spec
                  </a>
                </li>
              )}
            </ul>
          </div>
        </div>
      </div>
      <div class="cv-next">
        <h3>Not covered yet</h3>
        {gaps.length === 0 ? (
          <p class="reassure">
            Every operation was called and every declared status seen.
          </p>
        ) : (
          <>
            <ol class="next">
              {shown.map(({ op, text }) => (
                <li key={op.id}>
                  <span>
                    <Sig method={op.method} path={op.path} />{" "}
                    <span class="muted">{text}</span>
                  </span>
                  <button class="linkish" onClick={() => onOpen(op)}>
                    Show<span class="sr"> {op.id}</span>
                  </button>
                </li>
              ))}
            </ol>
            {gaps.length > 5 && (
              <button
                class="btn ghost"
                aria-expanded={all}
                onClick={() => setAll(!all)}
              >
                {all ? "Show fewer" : `Show ${gaps.length - 5} more`}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ---- the operation table ------------------------------------------------------------------------------

const STATE_TEXT: Record<OperationCoverage["state"], string> = {
  full: "every declared status seen",
  partial: "called, some declared status not seen",
  "not-hit": "never called",
};

function StatusChips({ op }: { op: OperationCoverage }) {
  // A never-called operation has seen nothing: it shows no chip, so no status can look seen. Its declared
  // statuses are in the operation's detail, one click away.
  if (op.state === "not-hit") {
    return (
      <span class="muted">
        <span aria-hidden="true">–</span>
        <span class="sr">none seen, never called</span>
      </span>
    );
  }
  if (op.statuses.length === 0 && op.undeclaredStatuses.length === 0) {
    return <span class="muted">declares none</span>;
  }
  return (
    <span class="cv-chips">
      {op.statuses.map((status) => (
        <span
          key={status.status}
          class={`cv-chip ${status.covered ? "seen" : "unseen"}`}
        >
          {status.status}
          {status.covered ? (
            <span class="sr"> seen</span>
          ) : (
            <span class="cv-cue"> not seen</span>
          )}
        </span>
      ))}
      {op.undeclaredStatuses.map((status) => (
        <span key={`u${status.status}`} class="cv-chip und">
          <i class="cv-dot" aria-hidden="true" />
          {status.status}
          <span class="sr"> seen, not declared</span>
        </span>
      ))}
    </span>
  );
}

function OperationDetail({
  op,
  findings,
}: {
  op: OperationCoverage;
  findings: readonly CoverageFinding[];
}) {
  const named = findings.filter(
    (finding) =>
      finding.kind !== "undocumented" && finding.operationId === op.id
  );
  const refs = named.flatMap((finding) => finding.scenarios);
  return (
    <div class="cv-detail">
      <p class="near">
        {plural(op.exchanges, "exchange")} in {plural(op.scenarios, "scenario")}
        {op.tags.length > 0 && <> · {op.tags.join(", ")}</>}
        {op.deprecated && <> · deprecated</>}
      </p>
      {op.statuses.length > 0 ? (
        <table class="t cv-st-table">
          <caption class="sr">Declared statuses of {op.id}</caption>
          <thead>
            <tr>
              <th scope="col">Declared status</th>
              <th scope="col">Seen</th>
              <th scope="col" class="r">
                Exchanges
              </th>
            </tr>
          </thead>
          <tbody>
            {op.statuses.map((status) => (
              <tr key={status.status}>
                <th scope="row" class="code">
                  {status.status}
                </th>
                <td>
                  {status.covered ? (
                    <>
                      seen
                      {status.seen.length > 0 &&
                        (status.seen.length > 1 ||
                          String(status.seen[0]) !== status.status) && (
                          <span class="muted">
                            {" "}
                            as {status.seen.join(", ")}
                          </span>
                        )}
                    </>
                  ) : (
                    <span class="muted">not seen</span>
                  )}
                </td>
                <td class="r num">{status.exchanges}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p class="muted">The spec declares no statuses for this operation.</p>
      )}
      {op.undeclaredStatuses.length > 0 && (
        <p class="cv-und-line">
          <i class="cv-dot" aria-hidden="true" />
          Seen, not declared:{" "}
          {op.undeclaredStatuses.map((status, at) => (
            <span key={status.status}>
              {at > 0 && ", "}
              <span class="code">{status.status}</span> ×{status.exchanges}
            </span>
          ))}
        </p>
      )}
      {refs.length > 0 ? (
        <p class="cv-who">
          Scenarios behind its findings: <Scenarios refs={refs} max={3} />
        </p>
      ) : (
        op.scenarios > 0 && (
          <p class="cv-who muted">
            The document counts {plural(op.scenarios, "scenario")} for this
            operation and names only the ones behind a finding.
          </p>
        )
      )}
    </div>
  );
}

function OperationTable({
  doc,
  index,
  open,
  toggle,
}: {
  doc: CoverageDoc;
  index: number;
  open: ReadonlySet<string>;
  toggle: (id: string) => void;
}) {
  const [only, setOnly] = useState<"all" | "gaps">("all");
  const gaps = doc.operations.filter((op) => op.state !== "full");
  // An operation opened from the hero or a finding must be on the page, so it is shown whatever the filter says.
  const rows = only === "all" ? doc.operations : gaps;
  const forced = doc.operations.filter(
    (op) => open.has(op.id) && !rows.includes(op)
  );
  const visible = doc.operations.filter(
    (op) => rows.includes(op) || forced.includes(op)
  );
  return (
    <div>
      <div class="sec-head">
        <h3 id={`cv${index}-ops`} class="cv-maph">
          Operations
        </h3>
        <div class="seg" role="group" aria-label="Operations shown">
          <button aria-pressed={only === "all"} onClick={() => setOnly("all")}>
            All {doc.operations.length}
          </button>
          <button
            aria-pressed={only === "gaps"}
            onClick={() => setOnly("gaps")}
          >
            Not fully covered {gaps.length}
          </button>
        </div>
      </div>
      <div class="cv-tablewrap">
        <table class="t cv-ops">
          <thead>
            <tr>
              <th scope="col">Operation</th>
              <th scope="col" class="r">
                Calls
              </th>
              <th scope="col" class="r">
                Scenarios
              </th>
              <th scope="col">Declared statuses</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr>
                <td colSpan={4} class="muted">
                  Every operation is fully covered.
                </td>
              </tr>
            )}
            {visible.map((op) => {
              const at = doc.operations.indexOf(op);
              const id = `cv${index}-op${at}`;
              const isOpen = open.has(op.id);
              return [
                <tr
                  key={op.id}
                  id={id}
                  class={`cv-row s-${op.state} ${isOpen ? "open" : ""}`}
                >
                  <td>
                    <button
                      class="cv-opbtn"
                      aria-expanded={isOpen}
                      aria-controls={`${id}-detail`}
                      onClick={() => toggle(op.id)}
                    >
                      <span class="chev">
                        <Icon name="chevron" size={14} />
                      </span>
                      <span class="cv-opname">
                        <Sig method={op.method} path={op.path} />
                        <span class="count">{op.id}</span>
                        {op.state === "not-hit" && (
                          <span class="cv-never">never called</span>
                        )}
                        {op.deprecated && (
                          <span class="cv-tag">deprecated</span>
                        )}
                      </span>
                      <span class="sr"> {STATE_TEXT[op.state]}</span>
                    </button>
                  </td>
                  <td class="r num">{op.exchanges}</td>
                  <td class="r num">{op.scenarios}</td>
                  <td>
                    <StatusChips op={op} />
                  </td>
                </tr>,
                isOpen && (
                  <tr key={`${op.id}-detail`} class="cv-drow">
                    <td colSpan={4} id={`${id}-detail`}>
                      <OperationDetail op={op} findings={doc.findings} />
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
      <ul class="cv-key" aria-label="Status key">
        <li>
          <span class="cv-chip seen" aria-hidden="true">
            200
          </span>
          declared, seen
        </li>
        <li>
          <span class="cv-chip unseen" aria-hidden="true">
            404
          </span>
          declared, not seen
        </li>
        <li>
          <span class="cv-chip und" aria-hidden="true">
            <i class="cv-dot" />
            503
          </span>
          seen, not declared
        </li>
      </ul>
    </div>
  );
}

// ---- findings -----------------------------------------------------------------------------------------

function Findings({
  doc,
  index,
  onOpen,
}: {
  doc: CoverageDoc;
  index: number;
  onOpen: (id: string) => void;
}) {
  if (doc.findings.length === 0) {
    return null;
  }
  const byId = new Map(doc.operations.map((op) => [op.id, op]));
  const opButton = (id: string) => {
    const op = byId.get(id);
    return (
      <button class="linkish" onClick={() => onOpen(id)}>
        {op ? `${op.method} ${op.path}` : id}
      </button>
    );
  };
  return (
    <div class="cv-findings">
      <h3 id={`cv${index}-find`}>
        Seen, but not in the spec{" "}
        <span class="count">{doc.findings.length}</span>
      </h3>
      <ul class="fnds">
        {doc.findings.map((finding, at) => (
          <li key={at} class="fnd">
            <i class="cv-dot" aria-hidden="true" />
            {finding.kind === "undocumented" && (
              <>
                <p class="fnd-h">
                  {finding.template ? (
                    <>
                      <span class="method">{finding.method}</span>{" "}
                      <code>{finding.template}</code> matches no operation
                    </>
                  ) : (
                    <>
                      A <span class="method">{finding.method}</span> call
                      matches no operation
                    </>
                  )}
                </p>
                <p class="note fnd-w">
                  {plural(finding.exchanges, "exchange")}
                  {finding.steps.length > 0 && (
                    <>
                      {" "}
                      · from{" "}
                      {finding.steps.map((step) => `“${step}”`).join(", ")}
                    </>
                  )}
                </p>
              </>
            )}
            {finding.kind === "undeclared-status" && (
              <>
                <p class="fnd-h">
                  <code>{finding.status}</code> came back, and the operation
                  does not declare it
                </p>
                <p class="note fnd-w">
                  {opButton(finding.operationId)} ·{" "}
                  {plural(finding.exchanges, "exchange")}
                </p>
              </>
            )}
            {finding.kind === "ambiguous" && (
              <>
                <p class="fnd-h">
                  <code>{finding.template}</code> was matched by a tie-break
                  between two templates
                </p>
                <p class="note fnd-w">
                  {opButton(finding.operationId)} ·{" "}
                  {plural(finding.exchanges, "exchange")}
                </p>
              </>
            )}
            <p class="note fnd-s">
              <Scenarios refs={finding.scenarios} max={1} />
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---- one spec, and the tab ----------------------------------------------------------------------------

function SpecView({ doc, index }: { doc: CoverageDoc; index: number }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [reveal, setReveal] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null);
  const toggle = (id: string): void => {
    const next = new Set(open);
    if (!next.delete(id)) {
      next.add(id);
    }
    setOpen(next);
  };
  const show = (id: string): void => {
    setOpen(new Set(open).add(id));
    setReveal(id);
  };
  useEffect(() => {
    if (reveal === null) {
      return;
    }
    const at = doc.operations.findIndex((op) => op.id === reveal);
    root.current
      ?.querySelector<HTMLElement>(`#cv${index}-op${at} .cv-opbtn`)
      ?.focus({ preventScroll: true });
    root.current
      ?.querySelector<HTMLElement>(`#cv${index}-op${at}`)
      ?.scrollIntoView({
        block: "nearest",
        behavior: reducedMotion() ? "auto" : "smooth",
      });
    setReveal(null);
  }, [reveal]);
  const { skipped } = doc;
  const notCounted =
    skipped.otherSpecs.reduce((sum, entry) => sum + entry.exchanges, 0) +
    skipped.withoutSpec;
  return (
    <section
      class="cv-spec sheet"
      id={`cv${index}-card`}
      aria-labelledby={`cv${index}`}
      ref={root}
    >
      <h2 class="cv-title" id={`cv${index}`}>
        {doc.spec.title}
        {doc.spec.version && <span class="count"> {doc.spec.version}</span>}
        <span class="count">
          {[
            doc.spec.source,
            doc.spec.hash && doc.spec.hash.replace("sha256:", "").slice(0, 12),
            doc.file,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </h2>
      <Gate doc={doc} />
      <Hero
        doc={doc}
        findings={doc.findings.length}
        onOpen={(op) => show(op.id)}
      />
      <OperationTable doc={doc} index={index} open={open} toggle={toggle} />
      <Findings doc={doc} index={index} onOpen={show} />
      <div class="cv-foot about">
        <Disclosure
          title="About this document"
          summary={`${plural(doc.inputs.exchanges, "exchange")} · ${plural(
            doc.inputs.scenarios,
            "scenario"
          )}`}
        >
          <table class="t kvt">
            <tbody>
              <tr>
                <th scope="row">Spec</th>
                <td class="mono">
                  {doc.spec.name}
                  {doc.spec.declaredVersion &&
                    ` (OpenAPI ${doc.spec.declaredVersion})`}
                </td>
              </tr>
              <tr>
                <th scope="row">Exchanges counted</th>
                <td class="num">{doc.inputs.exchanges}</td>
              </tr>
              <tr>
                <th scope="row">Scenarios that made them</th>
                <td class="num">{doc.inputs.scenarios}</td>
              </tr>
              {doc.inputs.sources !== undefined && (
                <tr>
                  <th scope="row">Run streams read</th>
                  <td class="num">{doc.inputs.sources}</td>
                </tr>
              )}
              {doc.spec.hash && (
                <tr>
                  <th scope="row">Spec hash</th>
                  <td class="mono">{doc.spec.hash}</td>
                </tr>
              )}
            </tbody>
          </table>
        </Disclosure>
        {notCounted > 0 && (
          <Disclosure
            title="Not counted"
            summary={plural(notCounted, "exchange")}
          >
            <ul class="cv-rules">
              {skipped.otherSpecs.map((entry) => (
                <li key={entry.specHash}>
                  {plural(entry.exchanges, "exchange")} recorded against another
                  version of {entry.spec ? <code>{entry.spec}</code> : "a spec"}{" "}
                  (<span class="mono">{entry.specHash.slice(0, 19)}</span>).
                  They are never mixed into these figures.
                </li>
              ))}
              {skipped.withoutSpec > 0 && (
                <li>
                  {plural(skipped.withoutSpec, "exchange")} made by a client
                  with no spec attached.
                </li>
              )}
            </ul>
          </Disclosure>
        )}
      </div>
    </section>
  );
}

/** A spec as the index and the quiet line name it: its name, and its file when two documents share a name. */
function labelsOf(docs: readonly CoverageDoc[]): string[] {
  const count = new Map<string, number>();
  for (const doc of docs) {
    count.set(doc.spec.name, (count.get(doc.spec.name) ?? 0) + 1);
  }
  return docs.map((doc) =>
    (count.get(doc.spec.name) ?? 0) > 1
      ? `${doc.spec.name} (${doc.file})`
      : doc.spec.name
  );
}

/**
 * The specs of the run, the ones it exercised first (most exchanges first, ties by name) as cards. A spec
 * with no exchange in this run is no card: it is named in one quiet line, and opens on a click. When no
 * spec was exercised (a smoke run) every spec is a card, in the order given. With more than one spec, an
 * index at the top names each with its headline figure and links to its card.
 */
export function CoveragePage() {
  const docs = coverage.value;
  const [shown, setShown] = useState<ReadonlySet<number>>(new Set());
  const [jump, setJump] = useState<string | null>(null);
  const labels = labelsOf(docs);
  const entries = docs.map((doc, index) => ({
    doc,
    index,
    label: labels[index] ?? doc.spec.name,
    exchanges: doc.inputs.exchanges,
  }));
  const anyExercised = entries.some((entry) => entry.exchanges > 0);
  const exercised = anyExercised
    ? entries
        .filter((entry) => entry.exchanges > 0)
        .sort(
          (a, b) =>
            b.exchanges - a.exchanges || a.doc.spec.name.localeCompare(b.doc.spec.name) || a.index - b.index
        )
    : entries;
  const quiet = anyExercised
    ? entries.filter((entry) => entry.exchanges === 0)
    : [];
  const opened = quiet.filter((entry) => shown.has(entry.index));
  useEffect(() => {
    if (jump === null) {
      return;
    }
    // `?.()`: a DOM without layout (a test's) has no scrollIntoView.
    document
      .getElementById(jump)
      ?.scrollIntoView?.({ behavior: reducedMotion() ? "auto" : "smooth" });
    setJump(null);
  }, [jump]);
  const toggle = (index: number): void => {
    const next = new Set(shown);
    if (next.delete(index)) {
      setShown(next);
      return;
    }
    setShown(next.add(index));
    setJump(`cv${index}-card`);
  };
  const card = (entry: (typeof entries)[number]) => (
    <SpecView
      key={`${entry.doc.file}|${entry.doc.spec.hash}|${entry.index}`}
      doc={entry.doc}
      index={entry.index}
    />
  );
  return (
    <div class="cv ov">
      {docs.length > 1 && (
        <nav class="cv-index" aria-label="Specs in this report">
          <ul>
            {[...exercised, ...quiet].map((entry) => {
              const { operations } = entry.doc.measures;
              const idle = quiet.includes(entry);
              return (
                <li key={entry.index}>
                  <a
                    href={`#cv${entry.index}-card`}
                    data-target={`cv${entry.index}-card`}
                    onClick={(event) => {
                      event.preventDefault();
                      if (idle && !shown.has(entry.index)) {
                        toggle(entry.index);
                      } else {
                        setJump(`cv${entry.index}-card`);
                      }
                    }}
                  >
                    {entry.label}
                  </a>{" "}
                  {idle ? (
                    <span class="muted">not exercised</span>
                  ) : (
                    <span
                      class="num"
                      title={`${operations.covered} of ${plural(
                        operations.total,
                        "operation"
                      )} called`}
                    >
                      {operations.covered}/{operations.total}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </nav>
      )}
      {exercised.map(card)}
      {quiet.length > 0 && (
        <p class="cv-unused muted">
          Not exercised by this run:{" "}
          {quiet.map((entry, at) => (
            <span key={entry.index}>
              {at > 0 && ", "}
              <button
                class="linkish"
                aria-expanded={shown.has(entry.index)}
                onClick={() => toggle(entry.index)}
              >
                {entry.label}
              </button>
            </span>
          ))}
        </p>
      )}
      {opened.map(card)}
    </div>
  );
}

/**
 * The Coverage tab of a group or module. A coverage document measures operations for the whole run and
 * does not say which scenario called which operation, so this tab does not split the figures. It shows
 * what the documents do say about the node: the calls its scenarios made that a spec does not describe
 * (the findings that name its scenarios), and says plainly that the figures are the run's.
 */
export function NodeCoverage({
  node,
  scenarios,
}: {
  node: NodeInfo;
  scenarios: readonly Scenario[];
}) {
  const mine = new Set(
    scenarios.map((scenario) => `${scenario.uri}\u0000${scenario.name}`)
  );
  const named = (ref: ScenarioRef): boolean =>
    mine.has(`${ref.uri ?? ""}\u0000${ref.name}`);
  const rows = coverage.value
    .map((doc, index) => ({
      doc,
      index,
      findings: doc.findings.filter((finding) => finding.scenarios.some(named)),
    }))
    .filter((row) => row.findings.length > 0);
  const kind = node.kind === "module" ? "module" : "group";
  return (
    <div class="cv cv-node">
      <p class="note">
        Coverage is measured for the whole run: the documents count operations
        and statuses, and do not say which scenario called which. This tab shows
        what they say about the calls this {kind}&rsquo;s scenarios made.{" "}
        <a href="#/x/coverage">Open the run&rsquo;s coverage</a>
      </p>
      {rows.length === 0 ? (
        <p class="muted">
          No call made by this {kind}&rsquo;s scenarios is flagged as missing
          from a spec.
        </p>
      ) : (
        rows.map(({ doc, index, findings }) => (
          <section key={`${doc.file}|${index}`} aria-label={doc.spec.title}>
            {coverage.value.length > 1 && (
              <p class="note">
                <strong>{doc.spec.title}</strong>
                {doc.spec.version && ` ${doc.spec.version}`}
              </p>
            )}
            <Findings
              doc={{ ...doc, findings }}
              index={index}
              onOpen={() => go("#/x/coverage")}
            />
          </section>
        ))
      )}
    </div>
  );
}

/** How many findings of the documents name a scenario of this list: the tab's badge. */
export function flaggedBy(scenarios: readonly Scenario[]): number {
  const mine = new Set(
    scenarios.map((scenario) => `${scenario.uri}\u0000${scenario.name}`)
  );
  return coverage.value.reduce(
    (total, doc) =>
      total +
      doc.findings.filter((finding) =>
        finding.scenarios.some((ref) => mine.has(`${ref.uri ?? ""}\u0000${ref.name}`))
      ).length,
    0
  );
}
