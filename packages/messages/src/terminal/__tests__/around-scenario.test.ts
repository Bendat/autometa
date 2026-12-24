import { describe, expect, it } from "vitest";

import { createTerminalReport, type WrittenScenario } from "../render.js";
import { attempt, entry, item, view } from "./views.js";

describe("the terminal report: aroundScenario", () => {
  it("is called below the headings, and closed after the scenario's last line", () => {
    const lines: string[] = [];
    const seen: WrittenScenario[] = [];
    const report = createTerminalReport({
      write: (line) => lines.push(line),
      color: false,
      aroundScenario: (scenario) => {
        seen.push(scenario);
        lines.push("<");
        return () => lines.push(">");
      },
    });
    report.scenario(view({ name: "one", attempts: [attempt({ items: [item({ text: "a step", logs: [entry("said", { source: "console" })] })] })] }));
    report.scenario(view({ name: "two", attempts: [attempt({ status: "failed" })] }));

    expect(lines).toEqual([
      "Feature: Orders",
      "<",
      "  ✓ Scenario: one",
      "    a step",
      "        said",
      ">",
      "<",
      "  ✗ Scenario: two",
      ">",
    ]);
    expect(seen.map((scenario) => [scenario.view.name, scenario.status])).toEqual([["one", "passed"], ["two", "failed"]]);
  });

  it("says a scenario a quarantine holds is held, and writes as before when nothing is returned", () => {
    const lines: string[] = [];
    const statuses: string[] = [];
    const report = createTerminalReport({
      write: (line) => lines.push(line),
      color: false,
      aroundScenario: (scenario) => {
        statuses.push(scenario.status);
        return undefined;
      },
    });
    report.scenario(
      view({
        name: "flaky till",
        attempts: [attempt({ status: "failed" })],
        outcome: { status: "failed", attempts: 1, quarantine: { state: "held", reason: "r", owner: "o", since: "2026-01-01" } },
      })
    );
    expect(statuses).toEqual(["held"]);
    expect(lines).toHaveLength(2);
  });
});
