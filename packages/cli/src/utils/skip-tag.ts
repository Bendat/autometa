import type { ProjectModel } from "@autometa/project";

/** Whether `test.skipTag` matches these tags, so the run reports the scenario skipped and does not run it. */
export type Skips = (tags: readonly string[]) => boolean;

/**
 * Whether the run skips every row it would take from this scenario. An outline with tagged Examples blocks is skipped
 * whole only when every block the selection keeps is: the model has no row count per block, so one that is skipped in
 * part counts all its selected rows.
 */
export const skippedWhole = (scenario: ProjectModel["features"][number]["scenarios"][number], skips: Skips): boolean => {
  const blocks = scenario.exampleTags;
  if (blocks === undefined) {
    return skips(scenario.tags);
  }
  const kept = scenario.keptBlocks ?? blocks.map((_, block) => block);
  return kept.every((block) => skips([...scenario.tags, ...(blocks[block] ?? [])]));
};
