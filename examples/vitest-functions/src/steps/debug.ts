import { tryGetAttachmentContext } from "@autometa/core/executor";

import { Then } from "../suite";

// Logs where the step that is running sits in its feature. The builder's `runtime.currentStep` also named the feature,
// the outline, the example row and the step definition with its source line; the suite tree's world holds the scenario's
// name and tags and the step's text, and the step itself is read from the executor's context for the keyword and line.
Then("I log the current step metadata", (world) => {
  const running = tryGetAttachmentContext();
  const lines: string[] = [];

  lines.push(`Scenario: ${world.scenario.name}`);
  if (world.scenario.tags.length > 0) {
    lines.push(`Tags: ${world.scenario.tags.join(" ")}`);
  }

  const step = running?.step;
  if (step) {
    const where = step.location ? ` (line ${step.location.line}:${step.location.column ?? 0})` : "";
    lines.push(`Step: ${step.keyword}${step.text}${where}`);
  } else {
    lines.push(`Step: ${world.step.text}`);
  }

  console.info(lines.join("\n"));
});
