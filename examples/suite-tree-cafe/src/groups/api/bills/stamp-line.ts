import { stampCard } from "../../../packs/stamp-card";

/**
 * A helper that reads the pack's slot without being handed anything: the pack's handle finds the running scenario.
 * It works from a step or hook of a node that has the pack in `use`, or of a node below one.
 */
export function stampLine(): string {
  const { stamps, url } = stampCard.state.card.get();
  return `${stamps} stamps at ${url}`;
}
