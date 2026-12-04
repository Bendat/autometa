import { Node, type SourceFile } from "ts-morph";
import { defineRule } from "../define-rule";
import {
  autometaImports,
  isNestedInFunction,
  referencesOf,
  type AutometaImport,
} from "../imports";
import type { RuleContext } from "../../types";

/** Renames that need no judgement (D-27: no aliases). */
const RENAMES: Readonly<Record<string, string>> = {
  // The release candidate's names for `Before` and `After`.
  BeforeScenario: "Before",
  AfterScenario: "After",
};

/**
 * v0 per-run hooks. `Setup` and `Teardown` were scoped: at the top of a file
 * they ran once around all scenarios, which is cucumber-js's `BeforeAll` and
 * `AfterAll`. Inside a `Feature` or `Rule` callback they have no v1 target.
 */
const TOP_LEVEL_RENAMES: Readonly<Record<string, string>> = {
  Setup: "BeforeAll",
  Teardown: "AfterAll",
};

/** v0 hook scopes with no decided v1 hook. */
const NO_TARGET = new Set([
  "BeforeScenarioOutline",
  "AfterScenarioOutline",
  "BeforeExamples",
  "AfterExamples",
  "BeforeRule",
  "AfterRule",
]);

function rename(
  sourceFile: SourceFile,
  imported: AutometaImport,
  target: string
): void {
  const uses = referencesOf(sourceFile, imported);
  const { specifier } = imported;
  const declaration = specifier.getImportDeclaration();
  const aliased = specifier.getAliasNode() !== undefined;

  if (aliased) {
    // `import { BeforeScenario as BS }` keeps working under the new name.
    specifier.setName(target);
    return;
  }

  const alreadyImported = declaration
    .getNamedImports()
    .some((other) => other !== specifier && other.getName() === target);
  for (const use of uses) use.replaceWithText(target);
  if (alreadyImported) {
    specifier.remove();
  } else {
    specifier.setName(target);
  }
}

function transformFile(sourceFile: SourceFile, context: RuleContext): void {
  for (const imported of autometaImports(sourceFile).values()) {
    const name = imported.importedName;

    const direct = RENAMES[name];
    if (direct !== undefined) {
      rename(sourceFile, imported, direct);
      continue;
    }

    const topLevel = TOP_LEVEL_RENAMES[name];
    if (topLevel !== undefined) {
      const uses = referencesOf(sourceFile, imported);
      const nested = uses.filter(isNestedInFunction);
      for (const use of nested) {
        context.report(
          use,
          "AM9002",
          `${name} inside a Feature or Rule callback has no v1 equivalent; ${topLevel} runs once per worker. Move it to the top of a step file or replace it with a scoped hook. Top-level uses of ${name} in this file were left as they are too.`
        );
      }
      if (nested.length === 0) rename(sourceFile, imported, topLevel);
      continue;
    }

    if (NO_TARGET.has(name)) {
      const uses = referencesOf(sourceFile, imported);
      const sites: Node[] = uses.length > 0 ? uses : [imported.specifier];
      for (const site of sites) {
        context.report(
          site,
          "AM9001",
          `${name} has no decided v1 hook yet. Left as it is.`
        );
      }
    }
  }
}

export const hookNames = defineRule({
  name: "hook-names",
  description:
    "Rename hooks to Cucumber's names: BeforeScenario/AfterScenario to Before/After, and v0 Setup/Teardown to BeforeAll/AfterAll.",
  since: "D-27",
  transform: transformFile,
});
