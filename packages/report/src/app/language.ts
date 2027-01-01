// The report's design language (D-218), as data: tones and chips. No DOM: `ui/language.tsx` draws them. Every panel
// uses these, so they say nothing about loads, coverage or scenarios.

/** Red: a declared gate did not hold. Amber: a flag, worth a look, not failing. Neutral: information (DL1, DL16). */
export type Tone = "fail" | "warn" | "info";

/**
 * A chip: `Kind · measure figure`, short and fixed (DL4, DL11). The kind word carries the meaning (`Failed`, `Held`,
 * `Errors`), so the chip reads right without its colour. Never a name: names go in the row (DL13). `detail` is the
 * whole fact in words, for a tooltip and a screen reader.
 */
export interface ChipFact {
  readonly tone: Tone;
  readonly kind: string;
  /** Level and metric, in the panel's words: `step p95`, `request p99`, `run errorRate`. */
  readonly measure?: string | undefined;
  /** The measured value in its unit: `1.55 s`, `71.4%`, `9`. */
  readonly figure?: string | undefined;
  readonly detail?: string | undefined;
}

/** At most this many chips on a row; past it, two and `+N` (DL5, DL14). */
export const CHIPS_PER_ROW = 3;

/** Lists inside a card show this many, then "N more" (DL9). */
export const FOLD_IN_CARD = 5;

/** Long lists page by this many, "Show 12 more · N left" (DL9). */
export const PAGE_SIZE = 12;

/** A chip's words: `Failed · step p95 1.55 s`, `Errors · 9`. */
export const chipText = (fact: ChipFact): string => {
  const value = [fact.measure, fact.figure].filter((part) => part !== undefined && part !== "").join(" ");
  return value === "" ? fact.kind : `${fact.kind} · ${value}`;
};

const TONE_ORDER: Record<Tone, number> = { fail: 0, warn: 1, info: 2 };

/** Red, then amber, then neutral; within a tone, the order given, which callers make worst first (DL15). */
export const byTone = <T extends ChipFact>(facts: readonly T[]): T[] =>
  facts
    .map((fact, at) => ({ fact, at }))
    .sort((a, b) => TONE_ORDER[a.fact.tone] - TONE_ORDER[b.fact.tone] || a.at - b.at)
    .map(({ fact }) => fact);

/**
 * The chips a row shows (DL14): all of them up to {@link CHIPS_PER_ROW}; past that, the two of highest tone and how many
 * more, with words for what the `+N` hides.
 */
export function chipsForRow<T extends ChipFact>(
  facts: readonly T[],
  max = CHIPS_PER_ROW
): { shown: T[]; more?: { count: number; label: string } } {
  const ordered = byTone(facts);
  if (ordered.length <= max) return { shown: ordered };
  const shown = ordered.slice(0, max - 1);
  const hidden = ordered.slice(max - 1);
  return {
    shown,
    more: { count: hidden.length, label: `${hidden.length} more: ${hidden.map((fact) => chipText(fact).toLowerCase()).join(", ")}` },
  };
}
