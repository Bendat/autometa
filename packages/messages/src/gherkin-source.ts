import { generateMessages } from "@cucumber/gherkin";
import {
  SourceMediaType,
  type Envelope,
  type GherkinDocument,
  type IdGenerator,
  type Location,
  type Pickle,
  type PickleStep,
} from "@cucumber/messages";
import type { SimplePickle } from "@autometa/gherkin";

/**
 * One feature file, parsed the way Cucumber parses it: the source, the Gherkin document and the
 * pickles, with Cucumber's ids. The mapper uses it to give Autometa's own pickles a Cucumber
 * pickle (and so a stable `pickleId` and `pickleStepId`s) to refer to.
 */
export interface LoadedFeature {
  readonly uri: string;
  /** `source`, `gherkinDocument`, `pickle` (and `parseError`) envelopes, in Cucumber's order. */
  readonly envelopes: readonly Envelope[];
  readonly pickles: readonly Pickle[];
  /** The line of the scenario (or outline) each pickle came from, by pickle id. */
  readonly scenarioLines: ReadonlyMap<string, number>;
}

export function loadFeature(uri: string, data: string, newId: IdGenerator.NewId): LoadedFeature {
  const envelopes = generateMessages(data, uri, SourceMediaType.TEXT_X_CUCUMBER_GHERKIN_PLAIN, {
    includeSource: true,
    includeGherkinDocument: true,
    includePickles: true,
    newId,
  });
  return loadedFeatureOf(uri, envelopes);
}

/**
 * A feature from the envelopes someone else wrote for it (`source`, `gherkinDocument`, `pickle`): a worker process maps
 * its scenarios against the pickles the main process wrote, so their ids agree, instead of parsing the file again.
 */
export function loadedFeatureOf(uri: string, envelopes: readonly Envelope[]): LoadedFeature {
  const document = envelopes.find((envelope) => envelope.gherkinDocument)?.gherkinDocument;
  const pickles = envelopes.flatMap((envelope) => (envelope.pickle ? [envelope.pickle] : []));
  const scenarioLocations = document ? indexScenarioLocations(document) : new Map<string, Location>();
  const scenarioLines = new Map<string, number>();
  for (const pickle of pickles) {
    const scenarioId = pickle.astNodeIds[0];
    const location = scenarioId === undefined ? undefined : scenarioLocations.get(scenarioId);
    if (location) {
      scenarioLines.set(pickle.id, location.line);
    }
  }
  return { uri, envelopes, pickles, scenarioLines };
}

function indexScenarioLocations(document: GherkinDocument): Map<string, Location> {
  const locations = new Map<string, Location>();
  const children = document.feature?.children ?? [];
  for (const child of children) {
    if (child.scenario) {
      locations.set(child.scenario.id, child.scenario.location);
    }
    for (const ruleChild of child.rule?.children ?? []) {
      if (ruleChild.scenario) {
        locations.set(ruleChild.scenario.id, ruleChild.scenario.location);
      }
    }
  }
  return locations;
}

/**
 * Finds the Cucumber pickle that is Autometa's `simple` pickle: same scenario line, same name,
 * same step texts and step arguments (after `redact`, because the feature was parsed from redacted
 * text). Outline rows that differ only in a data table or doc string are told apart by the
 * argument. Pickles in `claimed` are skipped, so two outline rows with identical values get two
 * different Cucumber pickles. Returns `undefined` when nothing matches.
 */
export function matchPickle(
  feature: LoadedFeature,
  simple: SimplePickle,
  claimed: ReadonlySet<string>,
  redact: (text: string) => string = (text) => text
): Pickle | undefined {
  // The feature was parsed from redacted text, so compare with Autometa's text redacted too.
  const name = redact(simple.name);
  const sameText = feature.pickles.filter(
    (pickle) =>
      pickle.name === name &&
      pickle.steps.length === simple.steps.length &&
      pickle.steps.every((step, index) => step.text === redact(simple.steps[index]?.text ?? ""))
  );
  // Rows of an outline can differ only in a table or doc string, so the arguments decide when the
  // text does not. Should the arguments match nothing (a feature that was rewritten between
  // parsing and the run), fall back to the text alone.
  const withArguments = sameText.filter((pickle) =>
    pickle.steps.every((step, index) => sameArgument(step, simple.steps[index], redact))
  );
  const sameContent = withArguments.length > 0 ? withArguments : sameText;
  const line = simple.scenario.location.line;
  const onLine = sameContent.filter((pickle) => feature.scenarioLines.get(pickle.id) === line);
  const candidates = onLine.length > 0 ? onLine : sameContent;
  return candidates.find((pickle) => !claimed.has(pickle.id)) ?? candidates[0];
}

/** True when the Cucumber step and Autometa's step carry the same data table or doc string. */
function sameArgument(
  cucumber: PickleStep,
  simple: SimplePickle["steps"][number] | undefined,
  redact: (text: string) => string
): boolean {
  const table = cucumber.argument?.dataTable;
  const docString = cucumber.argument?.docString;
  const simpleTable = simple?.dataTable;
  if (table) {
    return (
      simpleTable !== undefined &&
      table.rows.length === simpleTable.length &&
      table.rows.every((row, rowIndex) => {
        const cells = simpleTable[rowIndex] ?? [];
        return row.cells.length === cells.length && row.cells.every((cell, index) => cell.value === redact(cells[index] ?? ""));
      })
    );
  }
  if (docString) {
    return docString.content === redact(simple?.docString ?? "");
  }
  return simpleTable === undefined && simple?.docString === undefined;
}

/**
 * A Cucumber pickle built from Autometa's own, for a scenario whose feature file could not be
 * read or parsed. It has no AST node ids, because there is no Gherkin document to point at.
 */
export function synthesizePickle(
  simple: SimplePickle,
  uri: string,
  newId: IdGenerator.NewId,
  redact: (text: string) => string = (text) => text
): Pickle {
  return {
    id: newId(),
    uri,
    name: redact(simple.name),
    language: simple.language,
    steps: simple.steps.map((step) => ({
      id: newId(),
      text: redact(step.text),
      astNodeIds: [],
    })),
    tags: simple.tags.map((name) => ({ name: redact(name), astNodeId: "" })),
    astNodeIds: [],
  };
}
