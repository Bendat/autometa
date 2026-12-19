// Pieces of the Coverage tab that the flat list and the area view both draw.
import { computed } from "@preact/signals";
import { useState } from "preact/hooks";

import type {
  CoverageFinding,
  OperationCoverage,
  ScenarioRef,
} from "../../model/coverage.js";
import { plural } from "../format.js";
import { run } from "../state.js";

export const reducedMotion = (): boolean =>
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

export const keysOf = (ref: ScenarioRef): string[] =>
  scenarioIndex.value.get(`${ref.uri ?? ""}\u0000${ref.name}`) ?? [];

export const Sig = ({ method, path }: { method: string; path: string }) => (
  <>
    <span class="method">{method}</span> <code class="plain">{path}</code>
  </>
);

/** Scenario names a finding gives, as links to the run's scenarios; a few, then "+n more". */
export function Scenarios({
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
export function Donut({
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

export const STATE_TEXT: Record<OperationCoverage["state"], string> = {
  full: "every declared status seen",
  partial: "called, some declared status not seen",
  "not-hit": "never called",
};

/**
 * The declared statuses of an operation as chips. A seen status is filled. One the run did not see is dashed
 * and grey (shape, not only colour), and is named "400 not seen" for a pointer (its title) and a screen reader
 * (its label): the words are not printed on every chip, the legend of an open row and the key under the
 * table say it once. A status that came back and is not declared has a diamond.
 */
export function StatusChips({
  op,
  neverCalled = "dash",
}: {
  op: OperationCoverage;
  /** What a never-called operation shows where its chips would be: a dash (its row says so) or the words. */
  neverCalled?: "dash" | "words";
}) {
  // A never-called operation has seen nothing: it shows no chip, so no status can look seen. Its declared
  // statuses are in the operation's detail, one click away.
  if (op.state === "not-hit") {
    return neverCalled === "words" ? (
      <span class="muted">never called</span>
    ) : (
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
      {op.statuses.map((status) => {
        const label = `${status.status} ${
          status.covered ? "seen" : "not seen"
        }`;
        return (
          <span
            key={status.status}
            class={`cv-chip ${status.covered ? "seen" : "unseen"}`}
            role="img"
            aria-label={label}
            title={status.covered ? undefined : label}
          >
            {status.status}
          </span>
        );
      })}
      {op.undeclaredStatuses.map((status) => {
        const label = `${status.status} seen, not declared`;
        return (
          <span
            key={`u${status.status}`}
            class="cv-chip und"
            role="img"
            aria-label={label}
            title={label}
          >
            <i class="cv-dot" aria-hidden="true" />
            {status.status}
          </span>
        );
      })}
    </span>
  );
}

export function OperationDetail({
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
