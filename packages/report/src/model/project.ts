import type { FeatureInfo, NodeInfo, Run } from "./types.js";

/**
 * The project's structure: the root, its groups and their modules. A Messages stream carries
 * none of it, so a report that should show groups and modules is given it. `ProjectInput` is the
 * part of a run manifest (`autometa.project/v1`) the report reads, so a manifest can be passed as it is.
 * `projectFromList` reads the other document that has it, `autometa list --json --groups --modules --features`.
 */
export interface ProjectInput {
  readonly nodes: readonly NodeInput[];
  /** Which node each feature runs on, when known. A feature not listed is placed by its folder. */
  readonly features?:
    | readonly { readonly uri: string; readonly node: string }[]
    | undefined;
}

export interface NodeInput {
  readonly id: string;
  readonly kind: "root" | "group" | "module";
  readonly name: string;
  /** The display title the config gives (`title`, or `modules.titles`). Absent: the node shows its name. */
  readonly title?: string | undefined;
  readonly parent?: string | undefined;
  readonly dir?: string | undefined;
  /** Who owns the node, when the project file says so. */
  readonly owner?: string | undefined;
}

/** What a node is called on screen: its title when it has one, else its name. The id and the name keep their meaning. */
export const nodeTitle = (node: { readonly name: string; readonly title?: string | undefined }): string =>
  node.title ?? node.name;

const folder = (path: string): string =>
  `${path.replace(/^\.\//, "").replace(/\/$/, "")}/`;

/** The deepest node whose folder holds the feature, else `root`. */
export function nodeForUri(uri: string, nodes: readonly NodeInfo[]): string {
  let best: NodeInfo | undefined;
  for (const node of nodes) {
    if (node.dir === undefined || !uri.startsWith(folder(node.dir))) {
      continue;
    }
    if (
      best?.dir === undefined ||
      folder(node.dir).length > folder(best.dir).length
    ) {
      best = node;
    }
  }
  return best?.id ?? "root";
}

/** The node a feature file is on: the one the project listing gives it, else the deepest whose folder holds it. */
export const nodeOfFile = (run: Pick<Run, "nodes" | "featureNodes">, uri: string): string =>
  run.featureNodes?.[uri] ?? nodeForUri(uri, run.nodes ?? []);

/** Adds the project's nodes to a run, and the node each feature runs on. */
export function applyProject(run: Run, project: ProjectInput): Run {
  const nodes: NodeInfo[] = project.nodes.map((node) => ({
    id: node.id,
    kind: node.kind,
    name: node.name,
    ...(typeof node.title === "string" && node.title !== "" ? { title: node.title } : {}),
    parent: node.parent,
    dir: node.dir,
    ...(typeof node.owner === "string" && node.owner !== ""
      ? { owner: node.owner }
      : {}),
  }));
  if (!nodes.some((node) => node.kind === "root")) {
    nodes.unshift({ id: "root", kind: "root", name: "root" });
  }
  const given = new Map(
    (project.features ?? []).map((feature) => [feature.uri, feature.node])
  );
  const known = new Set(nodes.map((node) => node.id));
  run.nodes = nodes;
  run.featureNodes = Object.fromEntries([...given].filter(([, node]) => known.has(node)));
  run.features.forEach((feature: FeatureInfo) => {
    const listed = given.get(feature.uri);
    feature.node =
      listed !== undefined && known.has(listed)
        ? listed
        : nodeForUri(feature.uri, nodes);
  });
  return run;
}

/** The node's owner, or the nearest parent's that has one, and whether it was inherited. */
export function ownerOf(
  id: string,
  nodes: readonly NodeInfo[]
): { owner: string; inherited: boolean } | undefined {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const seen = new Set<string>();
  for (
    let node = byId.get(id);
    node !== undefined && !seen.has(node.id);
    node = node.parent === undefined ? undefined : byId.get(node.parent)
  ) {
    seen.add(node.id);
    if (node.owner !== undefined) {
      return { owner: node.owner, inherited: node.id !== id };
    }
  }
  return undefined;
}

/** A node and everything under it: ids are paths (`api`, `api/orders`). */
export const within = (node: string | undefined, under: string): boolean =>
  node !== undefined &&
  (under === "root" || node === under || node.startsWith(`${under}/`));

interface ListDocument {
  readonly groups?: readonly { readonly name: string; readonly title?: string }[];
  readonly modules?: readonly {
    readonly id: string;
    readonly group: string;
    readonly module: string;
    readonly title?: string;
  }[];
  readonly features?: readonly {
    readonly path: string;
    readonly node: string;
  }[];
}

/**
 * The structure from an `autometa.list/v1` document (`autometa list --json --groups --modules
 * --features`): groups, modules (`api/orders/refunds` is a module of `api/orders`) and the node of
 * every feature file, which is how a feature placed by a `@scope` tag lands on its module.
 */
export function projectFromList(list: ListDocument): ProjectInput {
  const modules = list.modules ?? [];
  const ids = new Set(modules.map((module) => module.id));
  const nodes: NodeInput[] = [
    { id: "root", kind: "root", name: "root" },
    ...(list.groups ?? []).map(
      (group): NodeInput => ({
        id: group.name,
        kind: "group",
        name: group.name,
        ...(group.title !== undefined ? { title: group.title } : {}),
        parent: "root",
      })
    ),
    ...modules.map((module): NodeInput => {
      const parts = module.id.split("/");
      const parentId = parts.slice(0, -1).join("/");
      return {
        id: module.id,
        kind: "module",
        name: parts[parts.length - 1] ?? module.module,
        ...(module.title !== undefined ? { title: module.title } : {}),
        parent: ids.has(parentId) ? parentId : module.group,
      };
    }),
  ];
  return {
    nodes,
    features: (list.features ?? []).map((feature) => ({
      uri: feature.path,
      node: feature.node,
    })),
  };
}
