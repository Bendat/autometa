import { appendFileSync } from "node:fs";

import { registerTestListener } from "@autometa/autometa/events";

// Writes a line for each scenario to the file `RESULTS_FILE` names. With the variable unset, it registers nothing.
const file = process.env.RESULTS_FILE;

if (file) {
  registerTestListener(
    {
      onStepCompleted({ event }) {
        if (event.metadata?.status === "failed") {
          appendFileSync(file, `  step failed: ${event.step.keyword.trim()} ${event.step.text}\n`);
        }
      },
      onScenarioCompleted({ event }) {
        const status = event.metadata?.status ?? "unknown";
        appendFileSync(file, `${status}: ${event.pickle.name}\n`);
      },
    },
    { name: "results" }
  );
}
