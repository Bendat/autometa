import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { Envelope } from "@cucumber/messages";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fixtureEnvelopes, fixtureRun } from "./__tests__/helpers.js";
import { cafeLoad } from "./__tests__/load-summary.js";
import { inEnvironment, shardOf, urisOf } from "./__tests__/shards.js";
import { buildReport, readHistoryFile, readReport } from "./build.js";
import { LOAD_SUMMARY_MEDIA_TYPE } from "./app/media-types.js";
import { AM3401, AM3413 } from "./errors.js";
import type { Run, TreeNode } from "./model/types.js";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "autometa-report-shards-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const cafe = fixtureEnvelopes("cafe-run.ndjson");
const uris = urisOf(cafe);
const half = Math.ceil(uris.length / 2);
const first = shardOf(cafe, { uris: uris.slice(0, half), id: "run-a", runHooks: true });
const second = shardOf(cafe, { uris: uris.slice(half), id: "run-b", later: 5 });

const template = "<body><!--AUTOMETA_DATA--></body>";

async function stream(name: string, envelopes: readonly object[]): Promise<string> {
  const path = join(dir, name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, envelopes.map((envelope) => JSON.stringify(envelope)).join("\n"), "utf8");
  return path;
}

const keys = (run: Run): string[] => run.scenarios.map((scenario) => scenario.key).sort();

const leaves = (node: TreeNode): string[] => [
  ...(node.scenarioKey === undefined ? [] : [node.scenarioKey]),
  ...node.children.flatMap(leaves),
];

const attachmentIds = (run: Run): string[] => [
  ...run.runAttachments,
  ...run.scenarios.flatMap((scenario) => [
    ...scenario.attachments,
    ...scenario.steps.flatMap((step) => step.attachments),
    ...scenario.hooks.flatMap((hook) => hook.attachments),
  ]),
];

/** The attachment bodies each scenario holds, by key: ids differ between the whole run and the combined shards. */
const bodies = (run: Run): Record<string, string[]> =>
  Object.fromEntries(
    run.scenarios.map((scenario) => [
      scenario.key,
      scenario.steps.flatMap((step) => step.attachments).map((id) => run.attachments[id]?.body ?? "missing"),
    ])
  );

/** An error with this code whose message holds every one of the texts. */
async function refusal(promise: Promise<unknown>, code: string, ...texts: string[]): Promise<void> {
  const error = await promise.then(
    () => undefined,
    (cause: unknown) => cause as Error & { code?: string }
  );
  expect(error?.code).toBe(code);
  for (const text of texts) {
    expect(error?.message).toContain(text);
  }
}

describe("a report of several streams", () => {
  it("holds the union of the shards' scenarios, with the totals summed", async () => {
    const whole = fixtureRun("cafe-run.ndjson");
    const run = await readReport({
      messages: [await stream("shard-1.ndjson", first), await stream("shard-2.ndjson", second)],
    });
    expect(keys(run)).toEqual(keys(whole));
    expect(run.totals).toEqual(whole.totals);
    expect(run.stepTotals).toEqual(whole.stepTotals);
    expect(run.features.map((feature) => feature.uri).sort()).toEqual(
      whole.features.map((feature) => feature.uri).sort()
    );
    run.features.forEach((feature, at) => expect(feature.idx).toBe(at));
    for (const scenario of run.scenarios) {
      expect(run.features[scenario.featureIdx]?.uri).toBe(scenario.uri);
    }
    expect(run.features.flatMap((feature) => leaves(feature.tree)).sort()).toEqual(keys(whole));
    expect(run.stepDefs.length).toBe(whole.stepDefs.length);
    expect(attachmentIds(run).every((id) => run.attachments[id] !== undefined)).toBe(true);
    expect(bodies(run)).toEqual(bodies(whole));
    expect(run.problems).toEqual(whole.problems);
  });

  it("spans from the earliest start to the latest finish, and keeps each shard's own figures", async () => {
    const a = await readReport({ messages: await stream("a.ndjson", first) });
    const b = await readReport({ messages: await stream("b.ndjson", second) });
    // Named in the other order: the order of the arguments changes nothing.
    const run = await readReport({ messages: [join(dir, "b.ndjson"), join(dir, "a.ndjson")] });
    expect(run).toEqual(await readReport({ messages: [join(dir, "a.ndjson"), join(dir, "b.ndjson")] }));
    expect(run.startedAt).toBe(a.startedAt);
    expect(run.finishedAt).toBe(b.finishedAt);
    expect(run.durationMs).toBeCloseTo((b.finishedAt ?? 0) - a.startedAt, 3);
    expect(run.finished).toBe(true);
    expect(run.success).toBe(a.success === true && b.success === true);
    expect(run.meta).toEqual(a.meta);
    expect(run.shards?.map((shard) => [shard.label, shard.id, shard.totals])).toEqual([
      ["a.ndjson", "run-a", a.totals],
      ["b.ndjson", "run-b", b.totals],
    ]);
    expect(run.shards?.[0]?.meta).toEqual(a.meta);
  });

  it("is not finished, and has no verdict, when one shard's stream stops early", async () => {
    const run = await readReport({
      messages: [
        await stream("done.ndjson", first),
        await stream("cut.ndjson", second.filter((envelope) => !envelope.testRunFinished)),
      ],
    });
    expect(run.finished).toBe(false);
    expect(run.finishedAt).toBeUndefined();
    expect(run.success).not.toBe(true);
    expect(run.durationMs).toBeGreaterThanOrEqual(4000);
  });

  it("names what differs between the runners, and tells shards of one file name apart by their folder", async () => {
    const on = (envelopes: Envelope[], os: string): Envelope[] =>
      envelopes.map((envelope) =>
        envelope.meta ? { meta: { ...envelope.meta, os: { name: os } } } : envelope
      );
    const run = await readReport({
      messages: [
        await stream("shard-1/run.ndjson", on(first, "linux")),
        await stream("shard-2/run.ndjson", on(second, "win32")),
      ],
    });
    expect(run.meta.os).toBe("linux, win32");
    expect(run.shards?.map((shard) => shard.label)).toEqual(["shard-1/run.ndjson", "shard-2/run.ndjson"]);
  });

  it("leaves the report of one stream as it was", async () => {
    const run = await readReport({ messages: [await stream("one.ndjson", cafe)] });
    expect(run).toEqual(fixtureRun("cafe-run.ndjson"));
  });

  it("adds one history point for the combined run, and the same one however often it is built", async () => {
    const history = join(dir, "history.jsonl");
    const messages = [await stream("h1.ndjson", first), await stream("h2.ndjson", second)];
    const options = { out: join(dir, "out.html"), history, append: true, template };
    const built = await buildReport({ messages, ...options });
    await buildReport({ messages: [...messages].reverse(), ...options });
    const points = await readHistoryFile(history);
    expect(points).toHaveLength(1);
    expect(Object.keys(points[0]?.scenarios ?? {}).sort()).toEqual(keys(fixtureRun("cafe-run.ndjson")));
    expect(points[0]).toMatchObject({ id: built.run.id, at: built.run.startedAt });
    expect(await readFile(options.out, "utf8")).toContain('"shards"');
  });

  it("takes the run id the shards share (AUTOMETA_RUN_ID)", async () => {
    const run = await readReport({
      messages: [
        await stream("s1.ndjson", shardOf(cafe, { uris: uris.slice(0, half), id: "ci7" })),
        await stream("s2.ndjson", shardOf(cafe, { uris: uris.slice(half), id: "ci7" })),
      ],
    });
    expect(run.id).toBe("ci7");
  });
});

describe("streams that cannot be one report", () => {
  it("refuses a scenario that two streams hold, naming the scenario and both files", async () => {
    const messages = [await stream("x.ndjson", first), await stream("y.ndjson", first)];
    await refusal(readReport({ messages }), AM3413, "x.ndjson", "y.ndjson", uris[0] ?? "");
  });

  it("refuses a file named twice, however it is written", async () => {
    const path = await stream("twice.ndjson", first);
    await refusal(readReport({ messages: [path, `${dir}/./twice.ndjson`] }), AM3413, "twice.ndjson", "named twice");
  });

  it("refuses two revisions of one feature file", async () => {
    const changed = first.map((envelope) =>
      envelope.gherkinDocument?.feature
        ? {
            gherkinDocument: {
              ...envelope.gherkinDocument,
              feature: { ...envelope.gherkinDocument.feature, name: "Another project" },
            },
          }
        : envelope
    );
    const messages = [await stream("p.ndjson", first), await stream("q.ndjson", changed)];
    await refusal(readReport({ messages }), AM3413, "p.ndjson", "q.ndjson", "differs");
  });

  it.each([
    ["remote", { git: { remote: "https://example.test/one.git" } }, { git: { remote: "https://example.test/two.git" } }],
    ["revision", { git: { revision: "aaaaaaa" } }, { git: { revision: "bbbbbbb" } }],
  ])("refuses streams of another %s", async (what, one, two) => {
    const at = (envelopes: Envelope[], ci: object): Envelope[] =>
      envelopes.map((envelope) =>
        envelope.meta ? ({ meta: { ...envelope.meta, ci: { name: "CI", ...ci } } } as Envelope) : envelope
      );
    const messages = [await stream("m.ndjson", at(first, one)), await stream("n.ndjson", at(second, two))];
    await refusal(readReport({ messages }), AM3413, what, "m.ndjson", "n.ndjson");
  });

  it("refuses streams of two implementations", async () => {
    const other = second.map((envelope) =>
      envelope.meta
        ? { meta: { ...envelope.meta, implementation: { name: "cucumber-js", version: "11" } } }
        : envelope
    );
    const messages = [await stream("i.ndjson", first), await stream("j.ndjson", other)];
    await refusal(readReport({ messages }), AM3413, "cucumber-js", "autometa");
  });

  it.each([
    ["a history file", '{"version":1,"id":"a","at":1,"durationMs":1,"totals":{},"scenarios":{}}\n'],
    ["an empty file", ""],
    ["a JSON value a line", "1\nnull\n"],
  ])("refuses %s as a run", async (_, text) => {
    const bad = join(dir, "bad.ndjson");
    await writeFile(bad, text, "utf8");
    await refusal(
      readReport({ messages: [await stream("ok.ndjson", first), bad] }),
      AM3401,
      "bad.ndjson",
      "not a Cucumber Messages file"
    );
  });
});

describe("streams of several environments", () => {
  // The two shards share no feature file: only the environment tells a kind of test from another shard of one run.
  it("are refused, naming both files and both environments", async () => {
    const messages = [
      await stream("domain.ndjson", inEnvironment(first, "domain")),
      await stream("component.ndjson", inEnvironment(second, "component")),
    ];
    await refusal(
      readReport({ messages }),
      AM3413,
      'the environment is "domain" in "domain.ndjson" and "component" in "component.ndjson"'
    );
  });

  it("combine when the environment is the same, and the run keeps it", async () => {
    const run = await readReport({
      messages: [
        await stream("ci-1.ndjson", inEnvironment(first, "ci")),
        await stream("ci-2.ndjson", inEnvironment(second, "ci")),
      ],
    });
    expect(run.meta.environment).toBe("ci");
    expect(run.shards?.map((shard) => shard.meta.environment)).toEqual(["ci", "ci"]);
    expect(run.runAttachments.map((id) => run.attachments[id]?.mediaType)).not.toContain(
      "application/vnd.autometa.run+json"
    );
  });

  it("combine when neither names one, as streams written before the record do", async () => {
    const run = await readReport({
      messages: [await stream("old-1.ndjson", first), await stream("old-2.ndjson", second)],
    });
    expect(run.meta.environment).toBeUndefined();
    expect(run.scenarios.length).toBe(fixtureRun("cafe-run.ndjson").scenarios.length);
  });

  it.each([
    ["first", "ci", undefined],
    ["second", undefined, "ci"],
  ])("are refused when only the %s names one", async (_, one, two) => {
    const messages = [
      await stream("one.ndjson", inEnvironment(first, one)),
      await stream("two.ndjson", inEnvironment(second, two)),
    ];
    const [named, unnamed] = one === undefined ? ["two.ndjson", "one.ndjson"] : ["one.ndjson", "two.ndjson"];
    await refusal(
      readReport({ messages }),
      AM3413,
      `the environment is "ci" in "${named}" and "${unnamed}" records none`
    );
  });
});

describe("streams of several loads", () => {
  /** The stream, with a load's summary attached to its run, as `autometa perf` attaches one. */
  const withLoad = (envelopes: readonly Envelope[]): Envelope[] => {
    const finished = envelopes.findIndex((envelope) => envelope.testRunFinished);
    const summary = {
      attachment: { mediaType: LOAD_SUMMARY_MEDIA_TYPE, body: JSON.stringify(cafeLoad()), contentEncoding: "IDENTITY" },
    } as Envelope;
    return [...envelopes.slice(0, finished), summary, ...envelopes.slice(finished)];
  };

  it("are refused: the report shows one load, and would read the first one's verdict for both", async () => {
    const messages = [await stream("load-1.ndjson", withLoad(first)), await stream("load-2.ndjson", withLoad(second))];
    await refusal(
      readReport({ messages }),
      AM3413,
      'a load summary is in "load-1.ndjson" and another in "load-2.ndjson": a report shows one load, so build a report from each load\'s stream on its own'
    );
  });

  it("combine when only one of them holds a load", async () => {
    const run = await readReport({
      messages: [await stream("with-load.ndjson", withLoad(first)), await stream("without.ndjson", second)],
    });
    expect(run.runAttachments.map((id) => run.attachments[id]?.mediaType)).toContain(LOAD_SUMMARY_MEDIA_TYPE);
  });
});

/** A feature with two scenarios of one name, and the stream of a process that ran the ones on these lines. */
function namesakes(id: string, lines: readonly number[]): object[] {
  const scenarios = [3, 6].map((line) => ({
    scenario: { id: `${id}-s${line}`, keyword: "Scenario", name: "Refund", location: { line }, tags: [], steps: [], examples: [] },
  }));
  const at = { seconds: 100, nanos: 0 };
  return [
    { meta: { implementation: { name: "autometa", version: "1.0.0" } } },
    {
      gherkinDocument: {
        uri: "features/refund.feature",
        feature: { keyword: "Feature", name: "Refunds", description: "", location: { line: 1 }, tags: [], children: scenarios },
      },
    },
    ...lines.map((line) => ({
      pickle: { id: `${id}-p${line}`, uri: "features/refund.feature", name: "Refund", astNodeIds: [`${id}-s${line}`], tags: [], steps: [] },
    })),
    { testRunStarted: { id, timestamp: at } },
    ...lines.flatMap((line) => [
      { testCase: { id: `${id}-c${line}`, pickleId: `${id}-p${line}`, testSteps: [] } },
      { testCaseStarted: { id: `${id}-a${line}`, testCaseId: `${id}-c${line}`, attempt: 0, timestamp: at } },
      { testCaseFinished: { testCaseStartedId: `${id}-a${line}`, timestamp: at } },
    ]),
    { testRunFinished: { success: true, timestamp: at } },
  ];
}

describe("scenarios of one name in one feature, split between shards", () => {
  it("get the keys a single run of the feature gives them", async () => {
    const whole = await readReport({ messages: [await stream("whole.ndjson", namesakes("w", [3, 6]))] });
    const run = await readReport({
      messages: [await stream("late.ndjson", namesakes("b", [6])), await stream("early.ndjson", namesakes("a", [3]))],
    });
    const byLine = (of: Run): [number, string][] =>
      of.scenarios.map((scenario): [number, string] => [scenario.line, scenario.key]).sort(([a], [b]) => a - b);
    expect(byLine(run)).toEqual(byLine(whole));
    expect(run.features.flatMap((feature) => leaves(feature.tree))).toEqual(
      whole.features.flatMap((feature) => leaves(feature.tree))
    );
  });
});

/** The text of the feature `namesakes` streams run, with the parts a signature of names and lines cannot see. */
const refunds = ({ step = "a paid order", tag = "", background = "a till" } = {}): string =>
  [
    "Feature: Refunds",
    tag,
    "  Scenario: Refund",
    `    Given ${step}`,
    "",
    "  Scenario: Refund",
    "    Given a voucher",
    `  # Background: ${background}`,
  ].join("\n");

const withSource = (envelopes: object[], data: string): object[] => [
  { source: { uri: "features/refund.feature", data, mediaType: "text/x.cucumber.gherkin+plain" } },
  ...envelopes,
];

describe("feature files two shards both read", () => {
  it.each([
    ["step text", { step: "an unpaid order" }],
    ["a tag", { tag: "  @slow" }],
    ["the Background", { background: "no till" }],
  ])("refuses two that differ in %s", async (_, change) => {
    const messages = [
      await stream("source-1.ndjson", withSource(namesakes("a", [3]), refunds())),
      await stream("source-2.ndjson", withSource(namesakes("b", [6]), refunds(change))),
    ];
    await refusal(
      readReport({ messages }),
      AM3413,
      "features/refund.feature",
      "source-1.ndjson",
      "source-2.ndjson",
      "differs"
    );
  });

  it("combines two whose text differs only in its line endings", async () => {
    const run = await readReport({
      messages: [
        await stream("unix.ndjson", withSource(namesakes("a", [3]), refunds())),
        await stream("windows.ndjson", withSource(namesakes("b", [6]), refunds().replace(/\n/g, "\r\n"))),
      ],
    });
    expect(run.scenarios).toHaveLength(2);
  });

  it("combines the shards of the recorded run, which carry their sources", async () => {
    expect(first.some((envelope) => envelope.source)).toBe(true);
    const run = await readReport({
      messages: [await stream("real-1.ndjson", first), await stream("real-2.ndjson", second)],
    });
    expect(run.scenarios).toHaveLength(fixtureRun("cafe-run.ndjson").scenarios.length);
  });

  it("refuses one scenario in two streams even when their keys differ", async () => {
    const tagged = (envelopes: object[], id: string): object[] =>
      envelopes.map((envelope) => {
        const { pickle } = envelope as Envelope;
        return pickle ? { pickle: { ...pickle, tags: [{ name: `@id:${id}`, astNodeId: "t" }] } } : envelope;
      });
    const messages = [
      await stream("old-id.ndjson", tagged(namesakes("a", [3]), "before")),
      await stream("new-id.ndjson", tagged(namesakes("b", [3]), "after")),
    ];
    await refusal(readReport({ messages }), AM3413, "features/refund.feature:3", "old-id.ndjson", "new-id.ndjson");
  });
});
