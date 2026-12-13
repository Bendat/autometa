import type { Scenario, ScenarioMark } from "../../model/types.js";
import { Icon } from "./icons.js";

/**
 * Small facts about a scenario that are neither its status nor an error, drawn as quiet marks.
 * This is the one place that knows how a `ScenarioMark` looks. Flaky (from history) and quarantined
 * are later slices: they add a kind to `ScenarioMark` and a case here, and every view that shows
 * marks (the tree row, the scenario header) picks them up.
 */
function describe(mark: ScenarioMark): { text: string; title: string } {
  switch (mark.kind) {
    case "passed-on-retry":
      return {
        text: "passed on retry",
        title: `It passed on attempt ${mark.attempts}`,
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
        const { text, title } = describe(mark);
        return (
          <span class="sig" key={mark.kind} title={title}>
            <Icon name="retry" size={14} label={compact ? text : undefined} />
            {!compact && text}
          </span>
        );
      })}
    </>
  );
}
