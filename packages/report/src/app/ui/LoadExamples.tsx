// A load's examples in the Load tab (performance-mode PF22, PF32): the iterations kept of a scenario or an error
// group, a row each, and the one opened drawn as the scenario view draws a scenario.
import type { LoadExemplar, LoadSummaryRecord } from "@autometa/messages";

import { exemplarScenario, type Example } from "../exemplar.js";
import { firstLine, fmtMs } from "../format.js";
import { FOLD_IN_CARD, type ChipFact } from "../language.js";
import { errorsGated } from "../load-summary.js";
import { stepDefs } from "../state.js";
import { Attachments } from "./Attachments.js";
import { Disclosure, FoldList, Row } from "./language.js";
import { ScenarioSteps } from "./Scenario.js";

const KIND_WORD: Record<LoadExemplar["kind"], string> = { slowest: "Slowest", failed: "Failed", typical: "Typical" };

/** Why it was kept, and that it failed: amber, or red when a bound on its scenario's errors is what failed. */
function chipsOf(record: LoadSummaryRecord, exemplar: LoadExemplar): ChipFact[] {
  const tone = errorsGated(record, "scenario", exemplar.scenario, exemplar.uri) ? "fail" : "warn";
  const failed: ChipFact = { tone, kind: "Failed" };
  if (exemplar.kind === "failed") return [failed];
  const why: ChipFact = { tone: "info", kind: KIND_WORD[exemplar.kind] };
  return exemplar.errorGroup === undefined ? [why] : [why, failed];
}

/** What went wrong in it, in one line: the first error its view holds. */
function errorLine(exemplar: LoadExemplar): string | undefined {
  const attempt = exemplar.view.attempts.at(-1);
  const error = attempt?.items.find((item) => item.error)?.error ?? attempt?.error;
  return error ? firstLine(error.message, 160) : undefined;
}

/** One kept iteration: when it ran, then its steps, hooks, exchanges and logs. */
function ExemplarView({ exemplar }: { exemplar: LoadExemplar }) {
  const scenario = exemplarScenario(exemplar.view, stepDefs.value.values());
  return (
    <div class="ld-example">
      <p class="note">
        due {fmtMs(exemplar.intendedMs)} · started {fmtMs(exemplar.startMs)} · latency {fmtMs(exemplar.latencyMs)} (service{" "}
        {fmtMs(exemplar.serviceMs)}) · worker {exemplar.worker}, VU {exemplar.vu} · group {exemplar.group}
      </p>
      {scenario.error && (
        <pre class="err" tabIndex={0}>
          {scenario.error.message}
        </pre>
      )}
      <ScenarioSteps
        keyword={scenario.keyword}
        steps={scenario.steps}
        hooks={scenario.hooks}
        attachments={scenario.attachments}
        definitionOf={scenario.definitionOf}
      >
        {scenario.loose.length > 0 && <Attachments ids={scenario.loose} attachments={scenario.attachments} />}
      </ScenarioSteps>
    </div>
  );
}

const countsOf = (examples: readonly Example[]): string =>
  (["slowest", "failed", "typical"] as const)
    .map((kind) => {
      const total = examples.filter(({ exemplar }) => exemplar.kind === kind).length;
      return total > 0 ? `${total} ${KIND_WORD[kind].toLowerCase()}` : "";
    })
    .filter(Boolean)
    .join(" · ");

/** The "Examples" disclosure; nothing when nothing was kept. `opened` is the record's index of the one shown. */
export function Examples({
  record,
  examples,
  open,
  onToggle,
  opened,
  onOpen,
  anchors,
}: {
  record: LoadSummaryRecord;
  examples: readonly Example[];
  open?: boolean;
  onToggle?: (open: boolean) => void;
  opened: number | undefined;
  onOpen: (at: number | undefined) => void;
  /** Whether each row can be scrolled to from a card's link (`ld-ex-<index>`). */
  anchors?: boolean;
}) {
  if (examples.length === 0) return null;
  // Folded after a few (DL9), but never so that the one shown is folded away.
  const size = Math.max(FOLD_IN_CARD, examples.findIndex(({ at }) => at === opened) + 1);
  return (
    <Disclosure cls="ld-examples" title="Examples" summary={countsOf(examples)} open={open ?? false} onToggle={onToggle}>
      <FoldList
        items={examples}
        size={size}
        more={(hidden) => `${hidden} more example${hidden === 1 ? "" : "s"}`}
        render={({ at, exemplar }) => {
          const shown = opened === at;
          return (
            <Row
              key={at}
              chips={chipsOf(record, exemplar)}
              name={errorLine(exemplar) ?? "Passed"}
              // A number stays with its word where the line wraps, as it does on a phone.
              path={`Started ${fmtMs(exemplar.startMs)} in · worker\u00a0${exemplar.worker}, VU\u00a0${exemplar.vu}`}
              figures={<span id={anchors ? `ld-ex-${at}` : undefined}>{fmtMs(exemplar.latencyMs)}</span>}
              action={{ label: shown ? "Close" : "Open", expanded: shown, onClick: () => onOpen(shown ? undefined : at) }}
            >
              {shown ? <ExemplarView exemplar={exemplar} /> : undefined}
            </Row>
          );
        }}
      />
    </Disclosure>
  );
}
