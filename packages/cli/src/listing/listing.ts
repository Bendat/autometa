import type { ProjectModel } from "@autometa/project/pure";

import { documentHead, numberDiagnostics, type CommandDocumentHead, type DocumentSelection, type RawDiagnostic } from "../report/document";
import { escapeGlob } from "../utils/glob";
import { exclusionLine } from "../utils/tag-filter";

export { escapeGlob };

/** The `schema` value of the JSON listing. It changes only when a field is removed or changes meaning. */
export const LISTING_SCHEMA = "autometa.list/v1";

/** What a job runs against: a whole group, one top-level module, or one feature file (or a shard of them). */
export type MatrixGranularity = "group" | "module" | "feature";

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
  /** The display title the config gives the group (D-183). Absent when it gives none; `name` is what `-g` takes. */
  readonly title?: string;
  /** Modules of the group, as paths inside it (`orders`, `orders/cancellations`), sorted. */
  readonly modules: readonly string[];
  /** The `autometa run` arguments that run exactly this group. */
  readonly args: readonly string[];
  readonly command: string;
}

export interface ListedModule extends ListingCounts {
  /** `<group>/<module path>`, accepted by `-m`. */
  readonly id: string;
  /** The display title the config gives the module (D-183). Absent when it gives none. */
  readonly title?: string;
  readonly group: string;
  /** The module's path inside its group. */
  readonly module: string;
  /** The enclosing module's id; absent on a top-level module. */
  readonly parent?: string;
  readonly args: readonly string[];
  readonly command: string;
}

export interface ListedFeature {
  /** The feature file, written the way `autometa run` takes it on its command line (relative to the working folder). */
  readonly path: string;
  /** The node that owns the file: a group (`api`), a module (`api/orders`), or `root`. */
  readonly node: string;
  /** Scenarios (and outlines, counted once) the tag expression keeps. */
  readonly scenarios: number;
  /** What sharding balances: scenarios, with an outline counting one per example row. */
  readonly weight: number;
  /** `path` with glob characters escaped, which is what `autometa run` must be given: it reads every path as a glob. */
  readonly pattern: string;
  /** The `autometa run` arguments that run exactly this file. */
  readonly args: readonly string[];
  readonly command: string;
}

export interface ListedShard {
  /** 1-based position. */
  readonly shard: number;
  /** How many shards there are. This is fewer than asked for when there are fewer features than that. */
  readonly of: number;
  /** The feature files in this shard, sorted. */
  readonly features: readonly string[];
  readonly scenarios: number;
  readonly weight: number;
  /** The `autometa run` arguments that run exactly this shard: the shared flags, then the files. */
  readonly args: readonly string[];
  readonly command: string;
}

export interface ListedSkips {
  /** The `test.skipTag` expression in effect. */
  readonly skipTag: string;
  /** Scenarios (and outlines, counted once) it skips among those selected. */
  readonly scenarios: number;
}

/** What `buildListing` returns: the body of the `autometa.list/v1` document, which `listDocument` puts under the head. */
export interface Listing {
  /** The profile (`-e`, `AUTOMETA_ENVIRONMENT`, the selector, or `default`). */
  readonly profile: string;
  /** The tag expression the counts use, or `null` when none applies. With an exclusion it is `(<selection>) and not (<exclusion>)`. */
  readonly tags: string | null;
  /** The `test.exclude` the counts leave out. Absent when there is none, or `--no-exclude` set it aside. */
  readonly exclude?: string;
  /** The selected scenarios `test.skipTag` skips: the counts, matrices and shards leave them out. Absent when there are none. */
  readonly skipped?: ListedSkips;
  /** Groups, sorted by name. Absent when the listing was asked for modules only. */
  readonly groups?: readonly ListedGroup[];
  /** Modules (submodules included), sorted by id. Absent when the listing was asked for groups only. */
  readonly modules?: readonly ListedModule[];
  /** Feature files with something to run, sorted by path. Present when features or shards were asked for. */
  readonly features?: readonly ListedFeature[];
  /** The features split into balanced shards. Present when shards were asked for. */
  readonly shards?: readonly ListedShard[];
  /** Features that belong to no group or module. `autometa run -g/-m` cannot select them. */
  readonly root: ListingCounts;
}

export interface BuildListingOptions {
  readonly include: { readonly groups: boolean; readonly modules: boolean; readonly features?: boolean };
  /** Split the features into this many shards (a positive integer). */
  readonly shards?: number | undefined;
  /** Writes a feature's project-relative uri as a path `autometa run` accepts from the working folder. */
  readonly featurePath?: ((uri: string) => string) | undefined;
  /** Flags every `run` command repeats so a job reproduces this listing: `-c`, `-e`, `-t`, `--no-exclude`. */
  readonly baseArgs?: readonly string[] | undefined;
  /** The `test.exclude` in effect, which the listing names. */
  readonly exclude?: string | undefined;
  /** What `test.skipTag` skips, which the caller has already left unselected in the model. */
  readonly skipped?: ListedSkips | undefined;
}


/**
 * A feature path as a `run` argument: glob-escaped, and with `./` in front when it starts with `-`, so
 * the command-line parser reads `./-smoke.feature` as a file, not as an unknown option.
 */
export const featureArgument = (path: string): string => escapeGlob(path.startsWith("-") ? `./${path}` : path);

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
      // The whole hierarchy: `-m a/b/c` selects `c` without its parent `a/b`, which still links it to `a`.
      // Which scenarios count is decided by their own `selected` flag, not by the node's.
      for (const node of model.nodes) {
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

  // A module selected below an unselected parent still has to be named by the job that runs it.
  const topModules = moduleNodes.filter((module) => !moduleNodes.some((other) => other.id === module.parent));
  const restricted = model.selection.modules.length > 0;

  const groups: ListedGroup[] = groupNodes.map((node) => {
    // With `-m`, the group's counts hold only the selected modules, so its job must name them too.
    const only = restricted
      ? topModules.filter((module) => module.id.startsWith(`${node.id}/`)).flatMap((module) => ["-m", module.id])
      : [];
    const args = [...base, "-g", node.id, ...only];
    return {
      name: node.id,
      ...(node.title !== undefined ? { title: node.title } : {}),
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
      ...(node.title !== undefined ? { title: node.title } : {}),
      group,
      module: node.id.slice(group.length + 1),
      ...(node.parent !== undefined && node.parent !== group ? { parent: node.parent } : {}),
      ...countsOf(model, descendantsOf(node.id)),
      args,
      command: commandFor(args),
    };
  });

  const wantsShards = options.shards !== undefined;
  const features: ListedFeature[] =
    options.include.features === true || wantsShards
      ? model.features
          .filter((feature) => feature.selected)
          .flatMap((feature) => {
            const { count, weight } = weightOf(feature.scenarios);
            if (count === 0) {
              return [];
            }
            const path = (options.featurePath ?? ((uri: string) => uri))(feature.uri);
            const pattern = featureArgument(path);
            const args = [...base, pattern];
            return [{ path, node: feature.node, scenarios: count, weight, pattern, args, command: commandFor(args) }];
          })
          .sort((a, b) => compare(a.path, b.path))
      : [];

  return {
    profile: model.profile?.name ?? "default",
    tags: model.selection.tags ?? null,
    ...(options.exclude !== undefined ? { exclude: options.exclude } : {}),
    ...(options.skipped !== undefined ? { skipped: options.skipped } : {}),
    ...(options.include.groups ? { groups } : {}),
    ...(options.include.modules ? { modules } : {}),
    ...(options.include.features === true || wantsShards ? { features } : {}),
    ...(wantsShards ? { shards: splitIntoShards(features, options.shards ?? 1, base) } : {}),
    root: countsOf(model, new Set(["root"])),
  };
};

/** Scenarios a feature runs, with each outline counting one per example row. */
const weightOf = (scenarios: ProjectModel["features"][number]["scenarios"]): { count: number; weight: number } => {
  let count = 0;
  let weight = 0;
  for (const scenario of scenarios) {
    if (!scenario.selected) {
      continue;
    }
    count += 1;
    weight += scenario.kind === "outline" ? Math.max(1, scenario.selectedExamples ?? scenario.examples ?? 1) : 1;
  }
  return { count, weight };
};

/**
 * Splits features into at most `count` shards with about the same weight. Longest first, each into
 * the lightest shard so far (the lowest number on a tie), with ties between features broken by path:
 * the same input always gives the same shards. Shards that would be empty are not made.
 */
export const splitIntoShards = (
  features: readonly ListedFeature[],
  count: number,
  base: readonly string[]
): readonly ListedShard[] => {
  const size = Math.max(1, Math.min(count, features.length));
  const buckets = Array.from({ length: size }, () => ({ paths: [] as ListedFeature[], weight: 0 }));
  const ordered = [...features].sort((a, b) => b.weight - a.weight || compare(a.path, b.path));
  for (const feature of ordered) {
    let lightest = buckets[0];
    for (const bucket of buckets) {
      if (lightest === undefined || bucket.weight < lightest.weight) {
        lightest = bucket;
      }
    }
    if (lightest !== undefined) {
      lightest.paths.push(feature);
      lightest.weight += feature.weight;
    }
  }
  return buckets
    .filter((bucket) => bucket.paths.length > 0)
    .map((bucket, index, all) => {
      const members = [...bucket.paths].sort((a, b) => compare(a.path, b.path));
      const args = [...base, ...members.map((member) => member.pattern)];
      return {
        shard: index + 1,
        of: all.length,
        features: members.map((member) => member.path),
        scenarios: members.reduce((sum, member) => sum + member.scenarios, 0),
        weight: bucket.weight,
        args,
        command: commandFor(args),
      };
    });
};

export interface MatrixEntry {
  /** A readable job name: the group, `<group>/<module>`, the feature file, or `shard <n>/<of>`. */
  readonly name: string;
  /** Absent for a shard, and for a feature outside every group. */
  readonly group?: string;
  /** Only when matrixing by module. */
  readonly module?: string;
  /** Only when matrixing by feature: the feature file. */
  readonly feature?: string;
  /** Only when sharding: this shard's number and the number of shards. */
  readonly shard?: number;
  readonly shards?: number;
  /** Only when sharding: how many feature files and scenarios the job runs. `scenarios` is also set per feature. */
  readonly features?: number;
  readonly scenarios?: number;
  /** The arguments after `autometa run`, as one shell-ready string. */
  readonly args: string;
}

export interface GithubMatrix {
  readonly include: readonly MatrixEntry[];
}

/**
 * The jobs for a CI matrix, in listing order. Anything with no scenarios to run is left out, so
 * a tag expression never produces an empty job. A listing with shards makes one job per shard;
 * `feature` makes one job per feature file. `module` matrices hold the top-level modules only:
 * a module's run already includes its submodules.
 */
export const buildMatrix = (listing: Listing, by: MatrixGranularity): GithubMatrix => {
  if (listing.shards !== undefined) {
    return {
      include: listing.shards.map((shard) => ({
        name: `shard ${shard.shard}/${shard.of}`,
        shard: shard.shard,
        shards: shard.of,
        features: shard.features.length,
        scenarios: shard.scenarios,
        args: shard.args.map(shellQuote).join(" "),
      })),
    };
  }
  if (by === "feature") {
    return {
      include: (listing.features ?? []).map((feature) => {
        const group = feature.node === "root" ? undefined : feature.node.split("/")[0];
        return {
          name: feature.path,
          ...(group !== undefined ? { group } : {}),
          feature: feature.path,
          scenarios: feature.scenarios,
          args: feature.args.map(shellQuote).join(" "),
        };
      }),
    };
  }
  if (by === "group") {
    return {
      include: (listing.groups ?? [])
        .filter((group) => !group.empty)
        .map((group) => ({ name: group.name, group: group.name, args: group.args.map(shellQuote).join(" ") })),
    };
  }
  return {
    // A module whose parent is not in the listing (`-m a/b/c` selects `c` alone) is the top of its subtree.
    include: (listing.modules ?? [])
      .filter((module) => !module.empty && !(listing.modules ?? []).some((other) => other.id === module.parent))
      .map((module) => ({
        name: module.id,
        group: module.group,
        module: module.id,
        args: module.args.map(shellQuote).join(" "),
      })),
  };
};

/** The `autometa.list/v1` document: the head every command's document starts with, then the listing's own fields. */
export interface ListDocument extends CommandDocumentHead {
  /** The `test.exclude` the counts leave out. Absent when there is none. */
  readonly exclude?: string;
  /** The selected scenarios `test.skipTag` skips, which the counts leave out. Absent when there are none. */
  readonly skipped?: ListedSkips;
  readonly groups?: readonly ListedGroup[];
  readonly modules?: readonly ListedModule[];
  readonly features?: readonly ListedFeature[];
  readonly shards?: readonly ListedShard[];
  readonly root: ListingCounts;
}

export interface ListDocumentOptions {
  readonly version: string;
  /** What was asked for with `-g` and `-m`, as typed. `paths` is always empty: `list` takes no paths. */
  readonly selection: Omit<DocumentSelection, "paths">;
  /** The warnings the listing met. Unsorted and unnumbered. */
  readonly diagnostics?: readonly RawDiagnostic[];
}

/** The listing as its JSON document. A listing that was produced is a success: `ok` is true and `exitCode` 0. */
export const listDocument = (listing: Listing, options: ListDocumentOptions): ListDocument => ({
  ...documentHead({
    schema: LISTING_SCHEMA,
    version: options.version,
    exitCode: 0,
    profile: listing.profile,
    tags: listing.tags,
    selection: { groups: options.selection.groups, modules: options.selection.modules, paths: [] },
    diagnostics: numberDiagnostics(options.diagnostics ?? []),
  }),
  ...(listing.exclude !== undefined ? { exclude: listing.exclude } : {}),
  ...(listing.skipped !== undefined ? { skipped: listing.skipped } : {}),
  ...(listing.groups !== undefined ? { groups: listing.groups } : {}),
  ...(listing.modules !== undefined ? { modules: listing.modules } : {}),
  ...(listing.features !== undefined ? { features: listing.features } : {}),
  ...(listing.shards !== undefined ? { shards: listing.shards } : {}),
  root: listing.root,
});

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

/** How a group or module is named in the text listing: its title with the name in brackets, or the name. */
const labelOf = (node: { readonly name?: string; readonly id?: string; readonly title?: string }): string => {
  const name = node.id ?? node.name ?? "";
  return node.title !== undefined ? `${node.title} (${name})` : name;
};

const countsText = (counts: ListingCounts): string =>
  counts.empty && counts.features === 0 && counts.scenarios === 0
    ? "nothing to run"
    : `${plural(counts.features, "feature")}, ${plural(counts.scenarios, "scenario")}`;

/** What a listing says once about what `test.skipTag` leaves out of it. */
export const skippedLine = ({ skipTag, scenarios }: ListedSkips): string =>
  `${plural(scenarios, "scenario")} left out: test.skipTag "${skipTag}" skips ${scenarios === 1 ? "it" : "them"}`;

/** The plain-text listing: one line per group, its modules indented beneath it. */
export const formatListingText = (listing: Listing): string => {
  const lines: string[] = [];
  lines.push(`Profile: ${listing.profile}${listing.tags !== null ? `, tags: ${listing.tags}` : ""}`);
  if (listing.exclude !== undefined) {
    lines.push(exclusionLine(listing.exclude));
  }
  if (listing.skipped !== undefined) {
    lines.push(skippedLine(listing.skipped));
  }
  const modules = listing.modules ?? [];
  if (listing.groups !== undefined) {
    lines.push("", "Groups:");
    if (listing.groups.length === 0) {
      lines.push("  (none)");
    }
    for (const group of listing.groups) {
      lines.push(`  ${labelOf(group)}  ${countsText(group)}`);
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
      lines.push(`  ${labelOf(module)}  ${countsText(module)}`);
    }
  }
  if (listing.features !== undefined && listing.shards === undefined) {
    lines.push("", "Features:");
    if (listing.features.length === 0) {
      lines.push("  (none)");
    }
    for (const feature of listing.features) {
      lines.push(`  ${feature.path}  ${plural(feature.scenarios, "scenario")}`);
    }
  }
  if (listing.shards !== undefined) {
    lines.push("", "Shards:");
    if (listing.shards.length === 0) {
      lines.push("  (none)");
    }
    for (const shard of listing.shards) {
      lines.push(
        `  ${shard.shard}/${shard.of}  ${plural(shard.features.length, "feature")}, ${plural(shard.scenarios, "scenario")}`
      );
      for (const path of shard.features) {
        lines.push(`    ${path}`);
      }
    }
  }
  if (!listing.root.empty || listing.root.features > 0) {
    lines.push("", `Outside any group: ${countsText(listing.root)}`);
  }
  return `${lines.join("\n")}\n`;
};
