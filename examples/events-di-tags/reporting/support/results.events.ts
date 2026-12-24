import { appendFileSync } from "node:fs";

import { registerTestListener } from "@autometa/autometa/events";

// Writes a line for each scenario to the file `RESULTS_FILE` names. With the variable unset, it writes nothing. The
// variable is read when a line is written, not as the module loads, which would be AM1102.
const record = (line: string): void => {
  const file = process.env.RESULTS_FILE;
  if (file) appendFileSync(file, line);
};

registerTestListener(
  {
    onStepCompleted({ event }) {
      if (event.metadata?.status === "failed") {
        record(`  step failed: ${event.step.keyword.trim()} ${event.step.text}\n`);
      }
    },
    onScenarioCompleted({ event }) {
      const status = event.metadata?.status ?? "unknown";
      record(`${status}: ${event.pickle.name}\n`);
    },
  },
  { name: "results" }
);
