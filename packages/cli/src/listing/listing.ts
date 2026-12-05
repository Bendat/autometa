import type { ProjectModel } from "@autometa/project/pure";

/** The `schema` value of the JSON listing. It changes only when a field is removed or changes meaning. */
export const LISTING_SCHEMA = "autometa.list/v1";

/** What a job runs against: a whole group, or one top-level module. */
export type MatrixGranularity = "group" | "module";

export interface ListingCounts {
  /** Features with at least one scenario the tag expression keeps. */
  readonly features: number;
  /** Scenarios (and outlines, counted once) the tag expression keeps. */
  readonly scenarios: number;
  /** True when nothing runs: no feature, or every scenario filtered out by tags. */
  readonly empty: boolean;
}

export interface ListedGroup extends ListingCounts {
  readonly name: string;
  /** Modules of the group, as paths inside it (`orders`, `orders/cancellations`), sorted. */
  readonly modules: readonly string[];
  /** The `autometa run` arguments that run exactly this group. */
  readonly args: readonly string[];
  readonly command: string;
}

export interface ListedModule extends ListingCounts {
  /** `<group>/<module path>`, accepted by `-m`. */
  readonly id: string;
  readonly group: string;
  /** The module's path inside its group. */
  readonly module: string;
  /** The enclosing module's id; absent on a top-level module. */
  readonly parent?: string;
  readonly args: readonly string[];
  readonly command: string;
}

export interface Listing {
  readonly schema: typeof LISTING_SCHEMA;
  /** The profile (`-e`, `AUTOMETA_ENVIRONMENT`, the selector, or `default`). */
  readonly profile: string;
  /** The tag expression the counts use, or `null` when none applies. */
  readonly tags: string | null;
  /** Groups, sorted by name. Absent when the listing was asked for modules only. */
  readonly groups?: readonly ListedGroup[];
  /** Modules (submodules included), sorted by id. Absent when the listing was asked for groups only. */
  readonly modules?: readonly ListedModule[];
  /** Features that belong to no group or module. `autometa run -g/-m` cannot select them. */
  readonly root: ListingCounts;
}

export interface BuildListingOptions {
  readonly include: { readonly groups: boolean; readonly modules: boolean };
  /** Flags every `run` command repeats so a job reproduces this listing: `-c`, `-e`, `-t`. */
  readonly baseArgs?: readonly string[] | undefined;
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const SAFE_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/u;

/** A shell word: left alone when it is plain, else single-quoted. */
export const shellQuote = (word: string): string =>
  SAFE_WORD.test(word) ? word : `'${word.split("'").join(`'\\''`)}'`;

export const commandFor = (args: readonly string[]): string => ["autometa", "run", ...args].map(shellQuote).join(" ");

const countsOf = (model: ProjectModel, nodes: ReadonlySet<string>): ListingCounts => {
  let features = 0;
  let scenarios = 0;
  for (const feature of model.features) {
    if (!nodes.has(feature.node)) {
      continue;
    }
    const kept = feature.scenarios.filter((scenario) => scenario.selected).length;
    scenarios += kept;
    if (kept > 0) {
      features += 1;
    }
  }
  return { features, scenarios, empty: scenarios === 0 };
};

/**
 * Builds the listing from a resolved project. It only reads the model, so it lists exactly the
 * nodes `autometa run -g/-m` would select and the scenarios `--tags` would keep.
 *
 * A group's and a module's counts include the modules beneath them, as `-g` and `-m` do.
 */
export const buildListing = (model: ProjectModel, options: BuildListingOptions): Listing => {
  const base = options.baseArgs ?? [];
  const selected = model.nodes.filter((node) => node.selected);
  const descendantsOf = (id: string): Set<string> => {
    const found = new Set<string>([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const node of selected) {
        if (node.parent !== undefined && found.has(node.parent) && !found.has(node.id)) {
          found.add(node.id);
          grew = true;
        }
      }
    }
    return found;
  };

  const moduleNodes = selected.filter((node) => node.kind === "module").sort((a, b) => compare(a.id, b.id));
  // `-m` selects modules without their group; the group is still listed, holding just those modules.
  const groupNodes = model.nodes
    .filter(
      (node) =>
        node.kind === "group" &&
        (node.selected || moduleNodes.some((module) => module.parent === node.id || module.id.startsWith(`${node.id}/`)))
    )
    .sort((a, b) => compare(a.id, b.id));

  const groups: ListedGroup[] = groupNodes.map((node) => {
    const args = [...base, "-g", node.id];
    return {
      name: node.id,
      modules: moduleNodes
        .filter((module) => module.id.startsWith(`${node.id}/`))
        .map((module) => module.id.slice(node.id.length + 1)),
      ...countsOf(model, descendantsOf(node.id)),
      args,
      command: commandFor(args),
    };
  });

  const modules: ListedModule[] = moduleNodes.map((node) => {
    const group = node.id.split("/")[0] ?? "";
    const args = [...base, "-g", group, "-m", node.id];
    return {
      id: node.id,
      group,
      module: node.id.slice(group.length + 1),
      ...(node.parent !== undefined && node.parent !== group ? { parent: node.parent } : {}),
      ...countsOf(model, descendantsOf(node.id)),
      args,
      command: commandFor(args),
    };
  });

  return {
    schema: LISTING_SCHEMA,
    profile: model.profile?.name ?? "default",
    tags: model.selection.tags ?? null,
    ...(options.include.groups ? { groups } : {}),
    ...(options.include.modules ? { modules } : {}),
    root: countsOf(model, new Set(["root"])),
  };
};

export interface MatrixEntry {
  /** A readable job name: the group, or `<group>/<module>`. */
  readonly name: string;
  readonly group: string;
  /** Only when matrixing by module. */
  readonly module?: string;
  /** The arguments after `autometa run`, as one shell-ready string. */
  readonly args: string;
}

export interface GithubMatrix {
  readonly include: readonly MatrixEntry[];
}

/**
 * The jobs for a CI matrix, in listing order. Anything with no scenarios to run is left out, so
 * a tag expression never produces an empty job. `module` matrices hold the top-level modules only:
 * a module's run already includes its submodules.
 */
export const buildMatrix = (listing: Listing, by: MatrixGranularity): GithubMatrix => {
  if (by === "group") {
    return {
      include: (listing.groups ?? [])
        .filter((group) => !group.empty)
        .map((group) => ({ name: group.name, group: group.name, args: group.args.map(shellQuote).join(" ") })),
    };
  }
  return {
    include: (listing.modules ?? [])
      .filter((module) => module.parent === undefined && !module.empty)
      .map((module) => ({
        name: module.id,
        group: module.group,
        module: module.id,
        args: module.args.map(shellQuote).join(" "),
      })),
  };
};

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

const countsText = (counts: ListingCounts): string =>
  counts.empty && counts.features === 0 && counts.scenarios === 0
    ? "nothing to run"
    : `${plural(counts.features, "feature")}, ${plural(counts.scenarios, "scenario")}`;

/** The plain-text listing: one line per group, its modules indented beneath it. */
export const formatListingText = (listing: Listing): string => {
  const lines: string[] = [];
  lines.push(`Profile: ${listing.profile}${listing.tags !== null ? `, tags: ${listing.tags}` : ""}`);
  const modules = listing.modules ?? [];
  if (listing.groups !== undefined) {
    lines.push("", "Groups:");
    if (listing.groups.length === 0) {
      lines.push("  (none)");
    }
    for (const group of listing.groups) {
      lines.push(`  ${group.name}  ${countsText(group)}`);
      if (listing.modules === undefined) {
        for (const module of group.modules) {
          lines.push(`    ${module}`);
        }
      }
    }
  }
  if (listing.modules !== undefined) {
    lines.push("", "Modules:");
    if (modules.length === 0) {
      lines.push("  (none)");
    }
    for (const module of modules) {
      lines.push(`  ${module.id}  ${countsText(module)}`);
    }
  }
  if (!listing.root.empty || listing.root.features > 0) {
    lines.push("", `Outside any group: ${countsText(listing.root)}`);
  }
  return `${lines.join("\n")}\n`;
};
