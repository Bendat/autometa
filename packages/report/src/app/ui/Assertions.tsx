// One assertion record as a row of the step or hook that made it.
import { countOf, keptBack, sentenceOf, type AssertionRow } from "../assertions.js";
import { redactLabel } from "../../model/redact.js";
import { drawsDiff, isSaid, rowMessage } from "../failure-text.js";
import { DiffView } from "./Attachments.js";
import { GherkinTable } from "./bits.js";
import { Icon } from "./icons.js";

const Extra = ({ title, open, children }: { title: string; open?: boolean; children: preact.ComponentChildren }) => (
  <details class="as-more" open={open}>
    <summary>{title}</summary>
    <div class="body">{children}</div>
  </details>
);

export function AssertionLine({ row, said }: { row: AssertionRow; said?: string | undefined }) {
  const failure = row.failure;
  const failures = row.folded?.failures ?? [];
  const diff = drawsDiff(row);
  const { columns, cells, truncated, actual } = row.compared ?? {};
  const table = columns && cells ? [columns, ...cells].map((line) => line.map(redactLabel)) : undefined;
  // Beside a diff, the message is left out when the step's own error already says it.
  const message = row.failure ? rowMessage(row) : "";
  const repeated = diff && isSaid(message, said);
  const notes = [
    row.mode === "soft" && !row.passed ? "soft" : "",
    row.attempts !== undefined ? `${row.attempts} ${row.attempts === 1 ? "attempt" : "attempts"}` : "",
    keptBack(row) ?? "",
  ].filter(Boolean);
  return (
    <li class={`as ${row.passed ? "ok" : "no"}`}>
      <span class="as-mark" role="img" aria-label={row.passed ? "Passed" : "Failed"}>
        {row.passed ? "✓" : "✗"}
      </span>
      <div class="as-main">
        <span class="as-text">{redactLabel(sentenceOf(row))}</span>
        {notes.length > 0 && <span class="as-note">{notes.join(", ")}</span>}
        {row.source && <span class="as-src">{row.source}</span>}
        {failures.length > 0 && (
          <Extra title={`${row.folded?.failed} failed`}>
            <ol class="as-failures">
              {failures.map((each) => (
                <li key={`${each.index}-${each.matcher}`}>
                  <b>{redactLabel(each.label ?? `element ${each.index}`)}</b>
                  <pre class="mono plain">{redactLabel(each.message)}</pre>
                </li>
              ))}
            </ol>
          </Extra>
        )}
        {failure && failures.length === 0 && (
          <Extra title="failure" open={diff}>
            {!repeated && <pre class="mono plain as-failure">{redactLabel(message)}</pre>}
            {diff && <DiffView expected={failure.expected} actual={failure.actual} />}
          </Extra>
        )}
        {(table || actual !== undefined) && (
          <Extra title={truncated ? "compared (cut at 2 KB)" : "compared"}>
            {table ? <GherkinTable rows={table} /> : <pre class="mono plain">{redactLabel(actual as string)}</pre>}
          </Extra>
        )}
        {row.lastFailure && (
          <Extra title="last failed attempt">
            <pre class="mono plain">{redactLabel(row.lastFailure)}</pre>
          </Extra>
        )}
      </div>
    </li>
  );
}

/** The quiet count of a step's assertions, which opens and closes their rows. */
export function AssertionCount({
  rows,
  open,
  toggle,
}: {
  rows: readonly AssertionRow[];
  open: boolean;
  toggle: () => void;
}) {
  const count = countOf(rows);
  return (
    <button type="button" class={`as-count ${open ? "open" : ""}`} aria-expanded={open} onClick={toggle}>
      <span class="chev">
        <Icon name="chevron" size={12} />
      </span>
      {count} {count === 1 ? "assertion" : "assertions"}
    </button>
  );
}
