import { recall } from "../world";
import type { TableRecord } from "@autometa/autometa/gherkin";
import { Then, When, docStringOf, tableOf } from "../suite";
import { ensure } from "@autometa/autometa";
import { expect } from "vitest";

interface Recipe extends TableRecord {
  name: string;
  base: string;
  additions: string;
}

class InventoryRow {
  item = "";
  quantity = 0;
}

// The headers "Item" and "Quantity" match the keys item and quantity, and quantity is read as a number.
Then("the table can be materialised as instances", { table: tableOf({ item: "string", quantity: "int" }) }, (world) => {
  const table = world.table;
  const items = table.hashes().map((row) => Object.assign(new InventoryRow(), row));
  ensure(items, { label: "Materialised inventory rows." })
    .toBeInstanceOf(Array)
    .toHaveLength(table.rows().length)
    .tap((materialised, context) => {
      ensure(context.isNot).toBe(false);
      ensure(
        materialised.every((row) => row instanceof InventoryRow),
        { label: "Materialised rows should be InventoryRow instances." },
      ).toBeTruthy();
    });

  ensure(items)
    .pluck("item", { label: "Inventory item should be a string." })
    .each((item) => item.toBeTypeOf("string"));

  ensure(items)
    .pluck("quantity", { label: "Inventory quantity should be a number." })
    .each((quantity) => quantity.toBeTypeOf("number"));
});

// A table that names no columns keeps every cell as the feature wrote it: text.
Then("the table preserves raw values when raw true", { table: tableOf() }, (world) => {
  const [first] = world.table.hashes();

  if (!first) {
    throw new Error(
      "Expected at least one record when materialising with raw=true.",
    );
  }

  ensure(typeof first.count, {
    label: "Raw count should remain a string.",
  }).toStrictEqual("string");
});

// Recipe catalog steps
When(
  "I register the following recipes",
  { table: tableOf({ name: "string", base: "string", additions: "string" }) },
  (world) => {
  const recipes: Recipe[] = world.table.hashes();

  if (!world.state.has("recipes")) {
    world.state.recipes = [];
  }

  for (const recipe of recipes) {
    world.state.recipes.push(recipe);
  }
}
);

Then("each recipe should exist in the recipe catalog", (world) => {
  const recipes = recall(world.state, "recipes");
  if (!recipes) {
    throw new Error("Recipe catalog should be initialized.");
  }
  if (recipes.length !== 2) {
    throw new Error(
      `Should have 2 recipes registered, but got ${recipes.length}.`,
    );
  }
});

Then(
  "the recipe {string} should list {string} as an addition",
  (recipeName, addition, world) => {
    const recipes = recall(world.state, "recipes");
    if (!recipes) {
      throw new Error("Recipe catalog should be initialized.");
    }

    const recipe = recipes.find((r: Recipe) => r.name === recipeName);
    if (!recipe) {
      throw new Error(`Recipe "${recipeName}" should exist in catalog.`);
    }

    const additions = recipe.additions.split(",").map((a) => a.trim());
    ensure(additions.includes(addition), {
      label: `Recipe "${recipeName}" should include "${addition}" in additions.`,
    }).toBeTruthy();
  },
);

// Tasting notes steps
When("I attach tasting notes for {string}", { docString: docStringOf() }, (recipeName, world) => {
  // Declared without `.optional()`: a feature that gives no doc string fails the step before it runs (AM2309).
  const docString = world.docString.content;

  if (!world.state.has("tastingNotes")) {
    world.state.tastingNotes = new Map();
  }

  world.state.tastingNotes.set(recipeName, docString);
});

Then(
  "the recipe {string} should store the tasting notes",
  (recipeName, world) => {
    const tastingNotes = recall(world.state, "tastingNotes");
    if (!tastingNotes) {
      throw new Error("Tasting notes storage should be initialized.");
    }

    const notes = tastingNotes.get(recipeName);
    if (!notes) {
      throw new Error(`Tasting notes for "${recipeName}" should exist.`);
    }
    
    ensure(notes.length > 0, {
      label: "Tasting notes should not be empty.",
    }).toBeTruthy();
  },
);

// Brew ratio steps
When(
  "I calculate brew ratio for {string}",
  { table: tableOf({ "coffee grams": "float", "water grams": "float" }), transpose: true },
  (beanName, world) => {
  const [data] = world.table.hashes();
  if (!data) {
    throw new Error("The vertical table has no values");
  }

  if (!world.state.has("brewRatios")) {
    world.state.brewRatios = new Map();
  }

  const coffeeGrams = data["coffee grams"];
  const waterGrams = data["water grams"];

  if (typeof coffeeGrams !== "number" || typeof waterGrams !== "number") {
    throw new Error("Coffee and water grams must be numbers");
  }

  const ratio = `1:${Math.round(waterGrams / coffeeGrams)}`;
  world.state.brewRatios.set(beanName, ratio);
}
);

Then("the brew ratio should equal {string}", (expectedRatio, world) => {
  const brewRatios = recall(world.state, "brewRatios");
  if (!brewRatios) {
    throw new Error("Brew ratios storage should be initialized.");
  }

  // Get the most recently calculated ratio
  const ratios = Array.from(brewRatios.values());
  const actualRatio = ratios[ratios.length - 1];

  if (!actualRatio) {
    throw new Error("A brew ratio should have been calculated.");
  }

  ensure(actualRatio, {
    label: `Brew ratio should be ${expectedRatio}.`,
  }).toStrictEqual(expectedRatio);
});
