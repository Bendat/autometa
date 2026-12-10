import { Then } from "../../suite";

// Logs where the step that is running sits in its feature. The builder's `runtime.currentStep` also named the outline and
// the step definition with its source line; the suite tree's world holds the feature, the scenario (with its outline row,
// when it is one) and the step's keyword, text and line.
Then("I log the current step metadata", (world) => {
  const { feature, scenario, step } = world;
  const lines: string[] = [];

  lines.push(`Feature: ${feature.name} (${feature.uri})`);
  lines.push(`Scenario: ${scenario.name}`);
  if (scenario.tags.length > 0) {
    lines.push(`Tags: ${scenario.tags.join(" ")}`);
  }
  if (scenario.example) {
    lines.push(`Example ${scenario.example.index}: ${JSON.stringify(scenario.example.values)}`);
  }
  lines.push(`Step: ${step.keyword} ${step.text} (line ${step.line})`);

  console.info(lines.join("\n"));
});
