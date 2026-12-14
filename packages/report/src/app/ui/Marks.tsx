import type { Scenario, ScenarioMark } from "../../model/types.js";
import { Icon } from "./icons.js";

/**
 * Small facts about a scenario that are neither its status nor an error, drawn as quiet marks.
 * This is the one place that knows how a `ScenarioMark` looks. Quarantined is one such kind: it is a
 * kind of `ScenarioMark` and a case here, and every view that shows marks (the tree row, the
 * scenario header) picks it up. Flaky is told by the history, so a report built without one has none.
 */
function describe(mark: ScenarioMark): {
  text: string;
  title: string;
  icon: string;
} {
  switch (mark.kind) {
    case "passed-on-retry":
      return {
        text: "passed on retry",
        title: `It passed on attempt ${mark.attempts}`,
        icon: "retry",
      };
    case "repeated": {
      const { of, passed, failed, other, attempts, incomplete } = mark;
      const ended = failed + other;
      const ran = passed + failed + other;
      if (incomplete) {
        return {
          text: `${ran} of ${of} ran`,
          title: `The run stopped after ${ran} of ${of} repetitions: ${passed} passed${failed > 0 ? `, ${failed} failed` : ""}. The scenario has no final verdict.`,
          icon: "retry",
        };
      }
      return {
        text: ended === 0 ? `${passed} of ${of} passed` : `${ended} of ${of} failed`,
        title:
          `Run ${of} times in one run, and every repetition must pass: ${passed} passed` +
          `${failed > 0 ? `, ${failed} failed` : ""}${other > 0 ? `, ${other} ended another way` : ""}` +
          `${attempts > passed + failed + other ? ` (${attempts} attempts in all, retries included)` : ""}`,
        icon: "retry",
      };
    }
    case "quarantined":
      return mark.state === "held"
        ? {
            text: "quarantined",
            title:
              `Held by autometa.quarantine.json: ${mark.reason} (${mark.owner}, since ${mark.since}` +
              `${mark.expires ? `, until ${mark.expires}` : ""}${mark.issue ? `, ${mark.issue}` : ""}). It failed, and the run did not fail for it.`,
            icon: "quarantine",
          }
        : {
            text: "quarantine entry can go",
            title: `It passed, so its entry in autometa.quarantine.json holds nothing (AM7005): ${mark.reason} (${mark.owner}, since ${mark.since}). Remove it.`,
            icon: "quarantine",
          };
    case "flaky":
      return {
        text: "flaky",
        title: `Flaky: ${mark.flips} flips between pass and fail in ${mark.runs} runs`,
        icon: "flaky",
      };
  }
}

export function Marks({
  scenario,
  compact = false,
}: {
  scenario: Scenario;
  compact?: boolean;
}) {
  if (scenario.marks.length === 0) {
    return null;
  }
  return (
    <>
      {scenario.marks.map((mark) => {
        const { text, title, icon } = describe(mark);
        return (
          <span class="sig" key={mark.kind} title={title}>
            <Icon name={icon} size={14} label={compact ? text : undefined} />
            {!compact && text}
          </span>
        );
      })}
    </>
  );
}
