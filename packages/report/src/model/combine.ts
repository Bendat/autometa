/**
 * One run from the streams of a run that was split over several processes (the shards of a CI job). Each stream is read
 * on its own, then the runs are put together here. Isomorphic: no file system.
 */
import { createHash } from "node:crypto";

import { LOAD_SUMMARY_MEDIA_TYPE } from "@autometa/messages";
import {
  emptyCounts,
  type Attachment,
  type FeatureInfo,
  type Run,
  type RunMeta,
  type Scenario,
  type ShardInfo,
  type StatusCounts,
  type StepDef,
  type TreeNode,
} from "./types.js";

/** One stream's run, and the name the report and its errors call it by. */
export interface Shard {
  readonly label: string;
  readonly run: Run;
  /** The text of each feature file the stream carries (its `source` messages), by uri. */
  readonly sources?: ReadonlyMap<string, string>;
}

/** Why the streams are not one run. */
export class CombineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CombineError";
  }
}

const unique = <T>(values: readonly (T | undefined)[]): T[] => [
  ...new Set(values.filter((value): value is T => value !== undefined)),
];

/** `autometa 1.0.0` is `autometa`: shards may run different versions of one implementation. */
const implementationName = (meta: RunMeta): string | undefined =>
  meta.implementation?.split(" ")[0];

/** Refuses two streams that say different things about where they came from. A stream that says nothing agrees. */
function checkOrigin(shards: readonly Shard[]): void {
  const facts: [string, (meta: RunMeta) => string | undefined][] = [
    ["implementation", implementationName],
    ["repository (ci.git.remote)", (meta) => meta.ci?.remote],
    ["revision (ci.git.revision)", (meta) => meta.ci?.revision],
  ];
  for (const [what, read] of facts) {
    let first: { label: string; value: string } | undefined;
    for (const { label, run } of shards) {
      const value = read(run.meta);
      if (value === undefined) {
        continue;
      }
      if (first === undefined) {
        first = { label, value };
      } else if (first.value !== value) {
        throw new CombineError(
          `the ${what} is "${first.value}" in "${first.label}" and "${value}" in "${label}"`
        );
      }
    }
  }
}

/**
 * Refuses two streams of different environments: the shards of one run use one, and two kinds of test that share no
 * feature file would otherwise read as shards. Unlike the facts above, saying nothing does not agree with naming one.
 */
function checkEnvironment(shards: readonly Shard[]): void {
  const [first, ...others] = shards;
  if (first === undefined) {
    return;
  }
  for (const other of others) {
    const one = first.run.meta.environment;
    const two = other.run.meta.environment;
    if (one === two) {
      continue;
    }
    if (one !== undefined && two !== undefined) {
      throw new CombineError(
        `the environment is "${one}" in "${first.label}" and "${two}" in "${other.label}"`
      );
    }
    const [named, unnamed] = one === undefined ? [other, first] : [first, other];
    throw new CombineError(
      `the environment is "${named.run.meta.environment}" in "${named.label}" and "${unnamed.label}" records none`
    );
  }
}

/**
 * Refuses two streams that each hold a load's summary: a report shows one load, and combining two would show the first
 * one's verdict for both. A load's own processes write one stream.
 */
function checkLoads(shards: readonly Shard[]): void {
  const loads = shards.filter(({ run }) =>
    run.runAttachments.some((id) => run.attachments[id]?.mediaType === LOAD_SUMMARY_MEDIA_TYPE)
  );
  const [one, two] = loads;
  if (one && two) {
    throw new CombineError(
      `a load summary is in "${one.label}" and another in "${two.label}": a report shows one load, so build a report ` +
        "from each load's stream on its own"
    );
  }
}

/** What a feature file says, without the ids, which every process makes anew. */
const signature = (node: TreeNode): string =>
  JSON.stringify([node.kind, node.line, node.name, node.children.map(signature)]);

/** A tree with the scenario links of both. Trees of one Gherkin document have the same shape. */
function mergeTree(into: TreeNode, from: TreeNode): TreeNode {
  const scenarioKey = into.scenarioKey ?? from.scenarioKey;
  const { notSelected: _notSelected, ...merged } = into;
  return {
    ...merged,
    ...(scenarioKey !== undefined ? { scenarioKey } : {}),
    // A scenario one shard's filter left out and another shard ran is one the run ran.
    ...(scenarioKey === undefined && (into.notSelected || from.notSelected)
      ? { notSelected: true }
      : {}),
    children: into.children.map((child, at) =>
      mergeTree(child, from.children[at] as TreeNode)
    ),
  };
}

/** A feature with no line has no Gherkin document in its stream: its tree is only the scenarios that ran. */
const hasDocument = (feature: FeatureInfo): boolean =>
  feature.tree.line !== undefined;

/** A checkout may give one file other line endings, or a byte order mark, on another runner. */
const normalized = (text: string): string =>
  text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

/** Refuses two streams whose copies of one feature, as `read` sees it, differ. A stream that has none agrees. */
function checkSame(
  shards: readonly Shard[],
  read: (shard: Shard) => Iterable<readonly [uri: string, says: string]>
): void {
  const seen = new Map<string, { label: string; says: string }>();
  for (const shard of shards) {
    for (const [uri, says] of read(shard)) {
      const first = seen.get(uri);
      if (first === undefined) {
        seen.set(uri, { label: shard.label, says });
      } else if (first.says !== says) {
        throw new CombineError(
          `the feature file "${uri}" differs between "${first.label}" and "${shard.label}", so they are not runs of the same code`
        );
      }
    }
  }
}

/**
 * Refuses two streams that read one feature file and saw different things in it: its text, and, for a stream that carries
 * no text, what its document says of names and lines. The trees are merged by position, so their shapes must agree.
 */
function checkFeatures(shards: readonly Shard[]): void {
  checkSame(shards, ({ sources }) =>
    [...(sources ?? [])].map(
      ([uri, text]) => [uri, normalized(text)] as const
    )
  );
  checkSame(shards, ({ run }) =>
    run.features
      .filter(hasDocument)
      .map((feature) => [feature.uri, signature(feature.tree)] as const)
  );
}

/**
 * Where a scenario is written: its feature file and line (for an outline, the row's). Not its key, which a tag or a name
 * can change. A scenario of a feature with no document has no line, and is told by its name.
 */
const place = ({ uri, line, name }: Scenario): string =>
  JSON.stringify([uri, line, line === 0 ? name : ""]);

/**
 * Refuses a scenario that two streams hold. Every stream numbers its own attempts from the first, so the two cannot be
 * told to be attempts of one run of the scenario, and counting it twice or picking one would be a guess.
 */
function checkScenarios(shards: readonly Shard[]): void {
  const seen = new Map<string, number>();
  shards.forEach(({ label, run }, shard) => {
    for (const scenario of run.scenarios) {
      const other = seen.get(place(scenario));
      if (other !== undefined && other !== shard) {
        throw new CombineError(
          `the scenario "${scenario.name}" (${scenario.uri}:${scenario.line}) is in both "${shards[other]?.label}" and "${label}"`
        );
      }
      seen.set(place(scenario), shard);
    }
  });
}

/** One scenario of a shard, under the key its stream gave it. */
interface Held {
  readonly shard: number;
  readonly scenario: Scenario;
}

/**
 * The keys that must change, for each shard. Two scenarios of one feature that share a name are told apart within a
 * stream by a `~2` suffix; a shard that ran only the second gave it the first one's key, so the suffixes are dealt again,
 * by line.
 */
function rekey(shards: readonly Shard[]): Map<string, string>[] {
  const byBase = new Map<string, Held[]>();
  shards.forEach(({ run }, shard) => {
    for (const scenario of run.scenarios) {
      const base = scenario.key.replace(/~\d+$/, "");
      const held = byBase.get(base);
      if (held) {
        held.push({ shard, scenario });
      } else {
        byBase.set(base, [{ shard, scenario }]);
      }
    }
  });
  const renamed = shards.map(() => new Map<string, string>());
  for (const [base, held] of byBase) {
    if (new Set(held.map((each) => each.shard)).size < 2) {
      continue;
    }
    [...held]
      .sort(
        (a, b) =>
          a.scenario.uri.localeCompare(b.scenario.uri) ||
          a.scenario.line - b.scenario.line
      )
      .forEach(({ shard, scenario }, at) => {
        renamed[shard]?.set(
          scenario.key,
          at === 0 ? base : `${base}~${at + 1}`
        );
      });
  }
  return renamed;
}

/**
 * A shard's run with names that cannot collide with another's: the new scenario keys, attachment ids under the shard's
 * number, and the step definition ids the combined run gave.
 */
function renamedRun(
  run: Run,
  at: number,
  keys: ReadonlyMap<string, string>,
  stepDefs: Map<string, StepDef>
): Run {
  const attachment = (id: string): string => `s${at + 1}-${id}`;
  const attachments = (ids: readonly string[]): string[] => ids.map(attachment);
  const defIds = new Map<string, string>();
  for (const definition of run.stepDefs) {
    let id = definition.id;
    for (let next = 2; ; next += 1) {
      const taken = stepDefs.get(id);
      if (taken === undefined) {
        stepDefs.set(id, { ...definition, id });
        break;
      }
      if (
        taken.expression === definition.expression &&
        taken.uri === definition.uri &&
        taken.line === definition.line
      ) {
        break;
      }
      id = `${definition.id}~${next}`;
    }
    defIds.set(definition.id, id);
  }
  const keyOf = (key: string): string => keys.get(key) ?? key;
  const tree = (node: TreeNode): TreeNode => ({
    ...node,
    ...(node.scenarioKey === undefined
      ? {}
      : { scenarioKey: keyOf(node.scenarioKey) }),
    children: node.children.map(tree),
  });
  return {
    ...run,
    features: run.features.map((feature) => ({
      ...feature,
      tree: tree(feature.tree),
    })),
    scenarios: run.scenarios.map((scenario) => ({
      ...scenario,
      key: keyOf(scenario.key),
      attachments: attachments(scenario.attachments),
      steps: scenario.steps.map((step) => ({
        ...step,
        attachments: attachments(step.attachments),
        ...(step.stepDefId === undefined
          ? {}
          : { stepDefId: defIds.get(step.stepDefId) ?? step.stepDefId }),
      })),
      hooks: scenario.hooks.map((hook) => ({
        ...hook,
        attachments: attachments(hook.attachments),
      })),
    })),
    attachments: Object.fromEntries(
      Object.values(run.attachments).map((each): [string, Attachment] => [
        attachment(each.id),
        { ...each, id: attachment(each.id) },
      ])
    ),
    runAttachments: attachments(run.runAttachments),
  };
}

/** The features of every run, each file once, numbered again. */
function mergeFeatures(runs: readonly Run[]): {
  features: FeatureInfo[];
  indexOf: Map<string, number>;
} {
  const features: FeatureInfo[] = [];
  const indexOf = new Map<string, number>();
  for (const feature of runs.flatMap((run) => run.features)) {
    const at = indexOf.get(feature.uri);
    if (at === undefined) {
      indexOf.set(feature.uri, features.length);
      features.push({ ...feature, idx: features.length });
      continue;
    }
    const known = features[at] as FeatureInfo;
    if (hasDocument(known) && hasDocument(feature)) {
      features[at] = { ...known, tree: mergeTree(known.tree, feature.tree) };
      continue;
    }
    const [whole, partial] = hasDocument(feature)
      ? [feature, known]
      : [known, feature];
    features[at] = {
      ...whole,
      idx: at,
      tree: {
        ...whole.tree,
        children: [...whole.tree.children, ...partial.tree.children],
      },
    };
  }
  return { features, indexOf };
}

/** What every shard says, once; where they differ, each thing they say. A link or a build number that differs is left out. */
function mergeMeta(metas: readonly RunMeta[]): RunMeta {
  const all = (read: (meta: RunMeta) => string | undefined) =>
    unique(metas.map(read)).sort().join(", ") || undefined;
  const same = (read: (meta: RunMeta) => string | undefined) => {
    const values = unique(metas.map(read));
    return values.length === 1 ? values[0] : undefined;
  };
  const ci = metas.some((meta) => meta.ci !== undefined)
    ? {
        name: all((meta) => meta.ci?.name),
        url: same((meta) => meta.ci?.url),
        buildNumber: same((meta) => meta.ci?.buildNumber),
        remote: same((meta) => meta.ci?.remote),
        revision: same((meta) => meta.ci?.revision),
        branch: same((meta) => meta.ci?.branch),
      }
    : undefined;
  return {
    // One for every shard (checkEnvironment).
    environment: same((meta) => meta.environment),
    implementation: all((meta) => meta.implementation),
    cli: all((meta) => meta.cli),
    runtime: all((meta) => meta.runtime),
    os: all((meta) => meta.os),
    cpu: all((meta) => meta.cpu),
    ...(ci === undefined ? {} : { ci }),
  };
}

const sum = (counts: readonly StatusCounts[]): StatusCounts => {
  const total = emptyCounts();
  for (const each of counts) {
    for (const status of Object.keys(total) as (keyof StatusCounts)[]) {
      total[status] += each[status];
    }
  }
  return total;
};

/** The id the shards share, else one made from all of theirs, so the same streams give the same history point. */
function combinedId(runs: readonly Run[]): string {
  const ids = unique(runs.map((run) => run.id || undefined)).sort();
  if (ids.length <= 1) {
    return ids[0] ?? "";
  }
  return createHash("sha1").update(ids.join("\n")).digest("hex");
}

/**
 * The runs of the shards as one run: every scenario of each, the totals added up, and the time from the earliest start to
 * the latest finish. The order the shards are given in changes nothing: they are taken in the order they started.
 *
 * @throws CombineError when the streams are not one run: another implementation, repository, revision or environment, a
 * feature file that differs, or a scenario that two of them hold.
 */
export function combineRuns(input: readonly Shard[]): Run {
  const shards = [...input].sort(
    (a, b) =>
      a.run.startedAt - b.run.startedAt || a.label.localeCompare(b.label)
  );
  checkOrigin(shards);
  checkEnvironment(shards);
  checkLoads(shards);
  checkFeatures(shards);
  checkScenarios(shards);
  const keys = rekey(shards);
  const stepDefs = new Map<string, StepDef>();
  const renamed = shards.map(({ label, run }, at) => ({
    label,
    run: renamedRun(run, at, keys[at] as Map<string, string>, stepDefs),
  }));
  const runs = renamed.map((shard) => shard.run);
  const { features, indexOf } = mergeFeatures(runs);
  // A stream without `testRunStarted` has no start to count from.
  const starts = runs.map((run) => run.startedAt).filter((at) => at > 0);
  const startedAt = starts.length === 0 ? 0 : Math.min(...starts);
  const end = Math.max(
    startedAt,
    ...runs.map((run) => run.startedAt + run.durationMs)
  );
  const finished = runs.every((run) => run.finished);
  const success = runs.some((run) => run.success === false)
    ? false
    : runs.every((run) => run.success === true)
      ? true
      : undefined;
  return {
    v: 1,
    id: combinedId(shards.map((shard) => shard.run)),
    startedAt,
    finishedAt: finished
      ? Math.max(...runs.map((run) => run.finishedAt ?? 0))
      : undefined,
    durationMs: end - startedAt,
    finished,
    success,
    meta: mergeMeta(runs.map((run) => run.meta)),
    features,
    scenarios: runs.flatMap((run) =>
      run.scenarios.map((scenario) => ({
        ...scenario,
        featureIdx: indexOf.get(scenario.uri) ?? scenario.featureIdx,
      }))
    ),
    stepDefs: [...stepDefs.values()],
    attachments: Object.assign({}, ...runs.map((run) => run.attachments)),
    runAttachments: runs.flatMap((run) => run.runAttachments),
    problems: runs.flatMap((run) => run.problems),
    totals: sum(runs.map((run) => run.totals)),
    stepTotals: sum(runs.map((run) => run.stepTotals)),
    shards: shards.map(
      ({ label, run }): ShardInfo => ({
        label,
        id: run.id,
        startedAt: run.startedAt,
        durationMs: run.durationMs,
        finished: run.finished,
        success: run.success,
        meta: run.meta,
        totals: run.totals,
      })
    ),
  };
}
