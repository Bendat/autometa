// The report's design language (D-218): the components every panel draws with. Neutral: nothing here knows about
// loads, coverage or scenarios, so Coverage and the functional view can move onto them (C1-C6, F1-F4).
import { chipText, chipsForRow, type ChipFact } from "../language.js";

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
