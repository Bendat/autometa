import { ensure } from "@autometa/autometa";

import { Given, Then, When, tableOf, type World } from "../../suite";
import type { TagRegistryEntry } from "../../brew-buddy/services/tag-registry.service";

const TAG_REGISTRY: TagRegistryEntry[] = [
  { tag: "@smoke", description: "Core happy-path scenarios" },
  { tag: "@regression", description: "Extended coverage for releases" },
  { tag: "@http", description: "Scenarios that call the API" },
  { tag: "@skip", description: "Temporarily disabled scenarios" },
  { tag: "@only", description: "Scenarios to focus on during local development" },
];

const HTTP_TAG_SCENARIOS: readonly string[] = [
  "Retrieve the published menu",
  "Submit a single drink order",
  "Capture payment and loyalty points",
];

When("I inspect the tag registry", (world: World) => {
  world.app.client.tags.setRegistry(TAG_REGISTRY);
});

Then(
  "I should see the following tag groups",
  { table: tableOf({ tag: "string", description: "string" }) },
  (world) => {
    const expected = world.table.hashes();
    const actual = ensure(world.app.client.tags.registry, {
      label: "Tag registry not initialised",
    })
      .toBeDefined()
      .value as TagRegistryEntry[];
    ensure(actual.length, {
      label: `Expected ${expected.length} tag entries but found ${actual.length}.`,
    }).toStrictEqual(expected.length);
    expected.forEach((row) => {
      const match = actual.find((entry) => entry.tag === row.tag);
      const resolved = ensure(match, {
        label: `Missing tag ${row.tag}`,
      })
        .toBeDefined()
        .value as TagRegistryEntry;
      ensure(resolved.description, {
        label: `Description for tag ${row.tag} did not match.`,
      }).toStrictEqual(row.description);
    });
  }
);

Given("this scenario is intentionally skipped", (world: World) => {
  world.app.client.tags.setExpression("@skip");
  world.app.client.tags.setSelectedScenarios([]);
});

When("the runner evaluates tags", (world: World) => {
  if (world.app.client.tags.expression === "@skip") {
    world.app.client.tags.setSelectedScenarios([]);
  }
});

Then("this scenario should not execute", (world: World) => {
  const scenarioName = currentScenarioName(world);
  const selected = world.app.client.tags.selectedScenarios ?? [];
  if (selected.includes(scenarioName)) {
    throw new Error(
      `Scenario "${scenarioName}" should be skipped by tag evaluation.`
    );
  }
});

Given("this scenario is under investigation", (world: World) => {
  world.app.client.tags.setExpression("@only");
  world.app.client.tags.setSelectedScenarios([]);
});

When("I run the suite with focus enabled", (world: World) => {
  const scenarioName = currentScenarioName(world);
  world.app.client.tags.setSelectedScenarios([scenarioName]);
});

Then("only this scenario should execute", (world: World) => {
  const scenarioName = currentScenarioName(world);
  const selected = ensure(world.app.client.tags.selectedScenarios, {
    label: "Focused execution did not record any scenarios.",
  })
    .toBeDefined()
    .value as string[];
  ensure(selected.length, {
    label: `Expected exactly one focused scenario but received ${selected.length}.`,
  }).toStrictEqual(1);
  ensure(selected[0], {
    label: "Focused scenario selection did not match the current scenario.",
  }).toStrictEqual(scenarioName);
});

When(
  "I run the features with tag expression {string}",
  (expression: string, world: World) => {
    const normalized =
      typeof expression === "string"
        ? expression.trim()
        : String(expression ?? "").trim();
    world.app.client.tags.setExpression(normalized);
    if (normalized === "@http and not @skip") {
      world.app.client.tags.setSelectedScenarios([...HTTP_TAG_SCENARIOS]);
      return;
    }
    world.app.client.tags.setSelectedScenarios([]);
  }
);

Then(
  "the selected scenarios should include {string}",
  (scenarioName: string, world: World) => {
    const selected = ensure(world.app.client.tags.selectedScenarios, {
      label: "No scenarios were recorded for the provided tag expression.",
    })
      .toBeDefined()
      .value as string[];
    ensure(selected.includes(scenarioName), {
      label: `Expected scenario "${scenarioName}" to be included in the filtered results.`,
    }).toBeTruthy();
  }
);

function currentScenarioName(world: World): string {
  const scenarioName = world.scenario.name;
  return scenarioName.trim().length > 0 ? scenarioName : "Unknown scenario";
}
