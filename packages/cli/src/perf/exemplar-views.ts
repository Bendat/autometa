/** What an exemplar's scenario view is built from: the project's root and where its step definitions are. */
import type { ViewLocation } from "@autometa/messages/view";

import type { CataloguePlan } from "../runtime/standalone-features";
import { rememberDefinitionLocations } from "../runtime/standalone-run";
import type { ExemplarViewSource } from "./exemplar-recorder";

export function exemplarViewsOf(projectRoot: string, plans: readonly CataloguePlan[]): ExemplarViewSource {
  const locations = new Map<string, ViewLocation>();
  for (const plan of plans) rememberDefinitionLocations(locations, plan);
  return { root: projectRoot, definitions: (id) => locations.get(id) };
}
