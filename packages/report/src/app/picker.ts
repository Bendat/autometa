// What the filter pickers offer, and what a search leaves of it. No DOM: `ui/Picker.tsx` draws it.
import { nodeTitle } from "../model/project.js";
import type { NodeInfo } from "../model/types.js";

export interface PickerOption {
  readonly value: string;
  readonly label: string;
  /** Shown quietly beside the label: a node's id, when its title says something else. */
  readonly secondary?: string;
  readonly count?: number;
  readonly depth: number;
  /** The values of the options this one is under, outermost first. */
  readonly ancestors: readonly string[];
  /** The labels of those, for a reader who cannot see the indent. */
  readonly path?: string;
}

/** An option a search shows: it matches, or it is only there to say what a match is under. */
export interface Found {
  readonly option: PickerOption;
  readonly match: boolean;
}

/** Groups and modules as a tree in order: each is followed by what is under it, one level deeper. */
export function nodeOptions(nodes: readonly NodeInfo[]): PickerOption[] {
  const real = nodes.filter((node) => node.kind !== "root");
  const ids = new Set(real.map((node) => node.id));
  const under = new Map<string | undefined, NodeInfo[]>();
  for (const node of real) {
    const parent =
      node.parent !== undefined && ids.has(node.parent)
        ? node.parent
        : undefined;
    under.set(parent, [...(under.get(parent) ?? []), node]);
  }
  const options: PickerOption[] = [];
  const walk = (
    parent: string | undefined,
    ancestors: readonly string[],
    labels: readonly string[]
  ): void => {
    for (const node of under.get(parent) ?? []) {
      const label = nodeTitle(node);
      options.push({
        value: node.id,
        label,
        ...(label === node.id ? {} : { secondary: node.id }),
        depth: ancestors.length,
        ancestors,
        ...(labels.length ? { path: labels.join(" › ") } : {}),
      });
      walk(node.id, [...ancestors, node.id], [...labels, label]);
    }
  };
  walk(undefined, [], []);
  return options;
}

/** What the trigger says for the chosen option: its label, or its value when another shares the label. */
export function pickedText(
  options: readonly PickerOption[],
  value: string
): string | undefined {
  const picked = options.find((option) => option.value === value);
  return picked &&
    options.some((other) => other !== picked && other.label === picked.label)
    ? picked.value
    : picked?.label;
}

/** The tags not yet chosen, in the order given, each with its number of scenarios. */
export const tagOptions = (
  counts: readonly (readonly [string, number])[],
  chosen: ReadonlySet<string>
): PickerOption[] =>
  counts
    .filter(([tag]) => !chosen.has(tag))
    .map(([tag, count]) => ({
      value: tag,
      label: tag,
      count,
      depth: 0,
      ancestors: [],
    }));

/** The options whose label or value holds the query, in their order, with what they are under. */
export function filterOptions(
  options: readonly PickerOption[],
  query: string
): Found[] {
  const needle = query.trim().toLowerCase();
  const matches = (option: PickerOption): boolean =>
    option.label.toLowerCase().includes(needle) ||
    option.value.toLowerCase().includes(needle);
  const matched = new Set(options.filter(matches));
  const context = new Set([...matched].flatMap((option) => option.ancestors));
  return options
    .filter((option) => matched.has(option) || context.has(option.value))
    .map((option) => ({ option, match: matched.has(option) }));
}
