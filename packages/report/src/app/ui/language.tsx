// The report's design language (D-218): the components every panel draws with. Neutral: nothing here knows about
// loads, coverage or scenarios, so Coverage and the functional view can move onto them (C1-C6, F1-F4).
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import { chipText, chipsForRow, FOLD_IN_CARD, type ChipFact } from "../language.js";
import { Icon } from "./icons.js";

/** One chip: `Kind · measure figure`, in its tone. */
export function Chip({ fact }: { fact: ChipFact }) {
  return (
    <span class={`chip ${fact.tone}`} title={fact.detail}>
      {chipText(fact)}
    </span>
  );
}

/** A row's chips: three at most, else two and `+N`, whose name says what it hides (DL5, DL14). */
export function Chips({ facts, max }: { facts: readonly ChipFact[]; max?: number }) {
  const { shown, more } = chipsForRow(facts, max);
  return (
    <>
      {shown.map((fact) => (
        <Chip key={chipText(fact)} fact={fact} />
      ))}
      {more && (
        <span class="chip more" aria-label={more.label} title={more.label}>
          +{more.count}
        </span>
      )}
    </>
  );
}

/**
 * The verdict card (DL2): mark · verdict word · one sentence that answers · one quiet context line. What failed goes
 * in it, as children: the gate line (DL3).
 */
export function VerdictCard({
  label,
  mark,
  word,
  tone,
  sentence,
  context,
  children,
}: {
  /** The card's accessible name. */
  label: string;
  mark: ComponentChildren;
  word: string;
  /** The word's colour class: `t-failed`, `t-passed`, `t-pending`. */
  tone: string;
  sentence: ComponentChildren;
  context?: ComponentChildren;
  children?: ComponentChildren;
}) {
  return (
    <section class="sheet verdict-card" aria-label={label}>
      <div class="vc-head">
        {mark}
        <div class="vc-main">
          <p class="vc-headline">
            <strong class={`vc-word ${tone}`}>{word}</strong> <span>{sentence}</span>
          </p>
          {context && <div class="note vc-context">{context}</div>}
        </div>
      </div>
      {children}
    </section>
  );
}

/**
 * A row (DL6, DL27): a mark, chips, the name (two lines, then clamped; the whole of it on hover and focus), a path line
 * that says what it measures, figures on the right, and an action. Pressing the row selects it when `onSelect` is
 * given; the action opens its place.
 */
export function Row({
  mark,
  chips,
  name,
  mono,
  path,
  figures,
  action,
  selected,
  onSelect,
  children,
}: {
  mark?: ComponentChildren;
  chips?: readonly ChipFact[];
  name: string;
  mono?: boolean;
  path?: string;
  figures?: ComponentChildren;
  action?: { label: string; onClick: () => void; expanded?: boolean } | undefined;
  selected?: boolean;
  onSelect?: () => void;
  /** What the row opens below itself, such as a short list to pick from. */
  children?: ComponentChildren;
}) {
  const body = (
    <>
      {mark}
      <span class="row-main">
        {chips && chips.length > 0 && (
          <span class="row-chips">
            <Chips facts={chips} />
          </span>
        )}
        <span class={`row-name${mono ? " mono" : ""}`} title={name}>
          {name}
        </span>
        {path && <span class="note row-path">{path}</span>}
      </span>
      {figures && <span class="row-figures">{figures}</span>}
    </>
  );
  return (
    <li class={`lg-row${selected ? " selected" : ""}`}>
      {onSelect ? (
        <button class="row-body" aria-pressed={selected ?? false} onClick={onSelect}>
          {body}
        </button>
      ) : (
        <div class="row-body">{body}</div>
      )}
      {action && (
        <button
          class="linkish row-action"
          {...(action.expanded !== undefined ? { "aria-expanded": action.expanded } : {})}
          onClick={action.onClick}
        >
          {action.label}
        </button>
      )}
      {children && <div class="row-more">{children}</div>}
    </li>
  );
}

/** "N more" under a list in a card (DL9): it shows {@link FOLD_IN_CARD}, and the rest on request. */
export function FoldList<T>({
  items,
  render,
  more,
  size = FOLD_IN_CARD,
}: {
  items: readonly T[];
  render: (item: T, at: number) => ComponentChildren;
  /** The fold's words for how many it hides: `4 more failed`. */
  more: (hidden: number) => string;
  size?: number;
}) {
  const [open, setOpen] = useState(false);
  const shown = open ? items : items.slice(0, size);
  const hidden = items.length - shown.length;
  return (
    <>
      <ul class="lg-rows">{shown.map(render)}</ul>
      {hidden > 0 && (
        <button class="linkish lg-more" aria-expanded={false} onClick={() => setOpen(true)}>
          {more(hidden)}
        </button>
      )}
    </>
  );
}

/**
 * The gate line (DL19 to DL21): under a hairline in the verdict card, its title and a quiet count, the failed rows
 * worst first (five, then "N more failed"), the held ones folded to one line, and the flags in one quiet amber line.
 */
export function GateLine({
  title,
  count,
  failed,
  held,
  flags,
}: {
  title: string;
  /** `1 failed · 3 held`. */
  count: string;
  failed: ComponentChildren;
  /** The held fold: `3 held · scenario p95, request p95`, and its rows when opened. */
  held?: { summary: string; rows: ComponentChildren } | undefined;
  flags?: { facts: readonly ChipFact[]; action?: { label: string; onClick: () => void } | undefined } | undefined;
}) {
  const [heldOpen, setHeldOpen] = useState(false);
  return (
    <div class="gate-line">
      <p class="gate-head">
        <strong>{title}</strong> <span class="note">{count}</span>
      </p>
      {failed}
      {held && (
        <div class="gate-held">
          <button class="linkish gate-fold" aria-expanded={heldOpen} onClick={() => setHeldOpen(!heldOpen)}>
            <span class={`lg-chev ${heldOpen ? "open" : ""}`} aria-hidden="true">
              ›
            </span>
            {held.summary}
          </button>
          {heldOpen && held.rows}
        </div>
      )}
      {flags && flags.facts.length > 0 && (
        <p class="gate-flags">
          <span class="note">Worth a look, not failing:</span> <Chips facts={flags.facts} max={flags.facts.length} />
          {flags.action && (
            <button class="linkish" onClick={flags.action.onClick}>
              {flags.action.label}
            </button>
          )}
        </p>
      )}
    </div>
  );
}

let sequence = 0;

/**
 * The one disclosure idiom (DL9): a row with a chevron, the title left, a one-line summary right, a labelled region
 * below. Sections, a step's distribution and its operations all open this way.
 */
export function Disclosure({
  title,
  summary,
  open: initial = false,
  children,
  cls = "",
  onToggle,
}: {
  title: ComponentChildren;
  summary?: ComponentChildren;
  open?: boolean;
  children: ComponentChildren;
  cls?: string;
  /** Told when the reader opens or closes it, so a page that also opens it can keep `open` in step. */
  onToggle?: ((open: boolean) => void) | undefined;
}) {
  const [open, setOpen] = useState(initial);
  const id = useRef(`dc${++sequence}`).current;
  // The whole summary on hover, whatever it holds: a clamped summary must never hide words for good.
  const summaryRef = useRef<HTMLSpanElement>(null);
  useEffect(() => setOpen(initial), [initial]);
  useEffect(() => {
    const element = summaryRef.current;
    if (element) element.title = element.textContent ?? "";
  });
  return (
    <div class={`disc ${open ? "open" : ""} ${cls}`}>
      <button
        id={`${id}-b`}
        class="disc-btn"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen(!open);
          onToggle?.(!open);
        }}
      >
        <span class="chev">
          <Icon name="chevron" size={14} />
        </span>
        <span class="disc-title">{title}</span>
        {summary !== undefined && (
          <span class="disc-sum" ref={summaryRef}>
            {summary}
          </span>
        )}
      </button>
      {open && (
        <div
          id={id}
          class="disc-body"
          role="region"
          aria-labelledby={`${id}-b`}
        >
          {children}
        </div>
      )}
    </div>
  );
}
