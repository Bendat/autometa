import type { ComponentChildren } from "preact";

import { STATUS_LABEL } from "../format.js";
import { paramSpans } from "../params.js";
import { isSecret } from "../../model/redact.js";
import {
  STATUSES,
  failsRun,
  type Status,
  type StatusCounts,
} from "../../model/types.js";
import { StatusMark } from "./icons.js";

/** Status as a mark plus its word. The word takes the status colour; nothing else does. */
export const StatusBadge = ({ status }: { status: Status }) => (
  <span class={`stat t-${status}`}>
    <StatusMark status={status} size={14} label={false} />
    {STATUS_LABEL[status]}
  </span>
);

/** The colour of a line that counts problems: red, unless one is held and none of them fails the run. */
export const toneOf = (
  problems: readonly { status: Status }[]
): "held" | "failed" =>
  problems.some((each) => each.status === "held") &&
  !problems.some((each) => failsRun(each.status))
    ? "held"
    : "failed";

/** Whether every one of them is held: the only case a line may call them all so. */
export const allHeld = (problems: readonly { status: Status }[]): boolean =>
  problems.every((each) => each.status === "held");

/** The ring's segments run in this order, clockwise from the top. */
const RING_ORDER: readonly Status[] = [
  "passed",
  "failed",
  "judge-error",
  "budget-exceeded",
  "inconclusive",
  "held",
  "pending",
  "skipped",
  "unknown",
];

/** Pass-rate ring: one figure in the middle, a segment per status around it. */
export function Ring({
  totals,
  total,
  size = 96,
}: {
  totals: StatusCounts;
  total: number;
  size?: number;
}) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const passRate = total ? (100 * totals.passed) / total : 0;
  const text = `${Math.round(passRate * 10) / 10}%`;
  let at = 0;
  const label = `${text} passed. ${STATUSES.filter((status) => totals[status])
    .map((status) => `${totals[status]} ${STATUS_LABEL[status].toLowerCase()}`)
    .join(", ")}`;
  return (
    <svg
      class="ring"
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
        stroke="var(--track)"
        stroke-width="5"
      />
      {RING_ORDER.map((status) => {
        const count = totals[status];
        if (!count || !total) {
          return null;
        }
        const length = (circumference * count) / total;
        const gap = length > 4 && count !== total ? 1.6 : 0;
        const segment = (
          <circle
            key={status}
            class={`seg c-${status}`}
            cx="50"
            cy="50"
            r={radius}
            fill="none"
            stroke="currentColor"
            stroke-width="5"
            stroke-dasharray={`${Math.max(length - gap, 0.5)} ${circumference}`}
            stroke-dashoffset={-at}
            transform="rotate(-90 50 50)"
          />
        );
        at += length;
        return segment;
      })}
      <text
        x="50"
        y="50"
        text-anchor="middle"
        dominant-baseline="central"
        class="ring-txt"
      >
        {text}
      </text>
    </svg>
  );
}

export const MiniBar = ({
  counts,
  total,
}: {
  counts: StatusCounts;
  total: number;
}) => (
  <span class="minibar" aria-hidden="true">
    {RING_ORDER.map((status) =>
      counts[status] ? (
        <i
          key={status}
          class={`s-${status}`}
          style={{ width: `${(100 * counts[status]) / Math.max(total, 1)}%` }}
        />
      ) : null
    )}
  </span>
);

/** Step text with the parameters set apart (spans come from the matching step definition's expression). */
export function StepText({
  text,
  expression,
  type,
}: {
  text: string;
  expression?: string | undefined;
  type?: string | undefined;
}) {
  const spans = paramSpans(text, expression, type).sort((a, b) => a[0] - b[0]);
  const out: ComponentChildren[] = [];
  let at = 0;
  spans.forEach(([start, end], index) => {
    if (start < at) {
      return;
    }
    if (start > at) {
      out.push(text.slice(at, start));
    }
    const value = text.slice(start, end);
    out.push(
      isSecret(value) ? (
        <span class="mask" key={index} title="Masked: looks like a secret">
          •••• redacted
        </span>
      ) : (
        <span class="prm" key={index}>
          {value}
        </span>
      )
    );
    at = end;
  });
  if (at < text.length) {
    out.push(text.slice(at));
  }
  return <span class="text">{out}</span>;
}

/** The disclosure row lives in the design-language module (D-218 L6); it is exported here too for older imports. */
export { Disclosure } from "./language.js";

/** A table as Gherkin writes it: the headings, then the rows. */
export function GherkinTable({ rows }: { rows: string[][] }) {
  return (
    <table class="gt">
      <tbody>
        {rows.map((cells, at) => (
          <tr key={at}>
            {cells.map((cell, column) =>
              at === 0 ? (
                <th key={column} scope="col">
                  {cell}
                </th>
              ) : (
                <td key={column}>{cell}</td>
              )
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export { StatusMark };

/** Unfolds a folded run of calls, and folds it again: the same button on the Steps tab and the Timeline. */
export function FoldButton({
  open,
  count,
  method,
  path,
  onClick,
}: {
  open: boolean;
  count: number;
  method: string;
  path: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      class="tl-fold"
      aria-expanded={open}
      aria-label={`${open ? "Hide" : "Show"} calls: ${count} of ${method} ${path}`}
      onClick={onClick}
    >
      {open ? "Hide" : "Show"} calls
    </button>
  );
}
