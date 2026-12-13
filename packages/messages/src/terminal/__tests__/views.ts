import type { ScenarioView, ViewAttempt, ViewItem, ViewLogEntry } from "../../view/types.js";

/** Small builders for hand-made views: a step, an attempt, a scenario, a log entry. */

export function item(overrides: Partial<ViewItem> & { text: string }): ViewItem {
  return { kind: "step", status: "passed", logs: [], attachments: [], ...overrides };
}

export function attempt(overrides: Partial<ViewAttempt> = {}): ViewAttempt {
  return { attempt: 0, status: "passed", items: [], logs: [], ...overrides };
}

export function view(overrides: Partial<ScenarioView> & { name: string }): ScenarioView {
  return {
    version: 1,
    feature: { keyword: "Feature", name: "Orders", uri: "orders.feature" },
    keyword: "Scenario",
    tags: [],
    attempts: [attempt()],
    ...overrides,
  };
}

export function entry(text: string, overrides: Partial<ViewLogEntry> = {}): ViewLogEntry {
  return { level: "info", source: "log", text, at: 0, ...overrides };
}

