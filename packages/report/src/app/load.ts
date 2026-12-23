import { selectedOnly } from "../model/not-selected.js";
import type { ReportData } from "../model/types.js";

import { loadEmbeddedPanels } from "./panels.js";
import { registerBundledPanels } from "./ui/bundled-panels.js";
import {
  applyDefaultFilter,
  config,
  coverage,
  expanded,
  history,
  initialExpansion,
  notSelected,
  run,
} from "./state.js";

/** Reads the data `buildReport` put in the file, and sets the report up for it. */
export function boot(): void {
  const element = document.getElementById("autometa-data");
  if (!element?.textContent) {
    return;
  }
  const data = JSON.parse(element.textContent) as ReportData;
  config.value = data.config;
  const selected = selectedOnly(data.run);
  run.value = selected.run;
  notSelected.value = selected.notSelected;
  coverage.value = data.coverage ?? [];
  history.value = data.history ?? [];
  registerBundledPanels();
  loadEmbeddedPanels(data.panels ?? []);
  expanded.value = initialExpansion(selected.run);
  applyDefaultFilter(selected.run);
}
