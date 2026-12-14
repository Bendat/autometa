import { describe, expect, it } from "vitest";

import { fixtureEnvelopes, fixtureRun } from "../__tests__/helpers.js";
import {
  buildSeries,
  flakiness,
  forReport,
  HISTORY_VERSION,
  historyBefore,
  historyNote,
  HistoryReadError,
  markFlaky,
  mergeHistory,
  parseHistory,
  passRateOf,
  readHistoryPoint,
  serializeHistory,
  coverageTrend,
  toHistoryPoint,
  trend,
  type HistoryEntry,
  type HistoryPoint,
  type Series,
} from "./history.js";
import type { CoverageDoc, OperationCoverage } from "./coverage.js";
import { readRun } from "./ingest.js";
import { scenarioKey } from "./identity.js";
import { redactEnvelopes } from "../build.js";

/** A point with the given scenarios (key to a code, or a code and attempts), `at` a minute from the epoch of 2026-12-13. */
const point = (
  at: number,
  scenarios: Record<string, string | [string, number]>,
  id = `run-${at}`
): HistoryPoint => ({
  version: HISTORY_VERSION,
  id,
  at: Date.UTC(2026, 11, 13) + at * 60_000,
  durationMs: 1000,
  totals: { passed: 1 },
  scenarios: Object.fromEntries(
    Object.entries(scenarios).map(([key, value]): [string, HistoryEntry] => [
      key,
      typeof value === "string" ? [value, 10] : [value[0], 10, value[1]],
    ])
  ),
});

/** The series of one scenario from codes written as a string: `p` passed, `f` failed, `-` absent, `r` passed on a retry. */
const seriesOf = (codes: string): Series => {
  const points = [...codes].map((code, at) =>
    point(at, code === "-" ? {} : { k: code === "r" ? ["p", 2] : code })
  );
  return (
    buildSeries(points).get("k") ?? { codes: "", durations: [], attempts: [] }
  );
};
const flakyOf = (codes: string) => flakiness(seriesOf(codes));

describe("toHistoryPoint", () => {
  const run = fixtureRun("all-features.ndjson");
  const found = toHistoryPoint(run);

  it("has a version, the run's id and start, its duration and its totals", () => {
    expect(found.version).toBe(1);
    expect(found.id).toBe(run.id);
    expect(found.at).toBe(run.startedAt);
    expect(found.durationMs).toBe(Math.round(run.durationMs));
    expect(found.totals).toEqual({
      passed: 7,
      failed: 2,
      pending: 1,
      skipped: 1,
      inconclusive: 1,
      "judge-error": 1,
      "budget-exceeded": 1,
    });
  });

  it("keys every scenario that finished by its stable key, with a status code and a duration", () => {
    expect(Object.keys(found.scenarios).sort()).toEqual(
      run.scenarios.map((scenario) => scenario.key).sort()
    );
    const pay = run.scenarios.find((s) => s.name === "Pay by mastercard");
    expect(found.scenarios[pay?.key ?? ""]).toEqual(["f", 25]);
    const codes = new Set(Object.values(found.scenarios).map((e) => e[0]));
    expect([...codes].sort()).toEqual(["b", "f", "i", "j", "n", "p", "s"]);
  });

  it("records how many attempts a scenario that was retried took", () => {
    const retried = run.scenarios.find((s) => s.name === "Retried and passed");
    expect(found.scenarios[retried?.key ?? ""]).toEqual(["p", 20, 2]);
    const once = run.scenarios.find((s) => s.name === "Order a flat white");
    expect(found.scenarios[once?.key ?? ""]).toHaveLength(2);
  });

  it("leaves out a scenario that did not finish", () => {
    const unfinished = {
      ...run,
      scenarios: run.scenarios.map((scenario, at) =>
        at === 0
          ? { ...scenario, done: false, status: "unknown" as const }
          : scenario
      ),
    };
    const first = run.scenarios[0]?.key ?? "";
    expect(toHistoryPoint(unfinished).scenarios[first]).toBeUndefined();
    expect(toHistoryPoint(unfinished).totals).not.toHaveProperty("unknown");
  });

  it("names no scenario, step, tag or file: only hashes and numbers", () => {
    const text = JSON.stringify(found);
    for (const scenario of run.scenarios) {
      expect(text).not.toContain(scenario.name);
      expect(text).not.toContain(scenario.uri);
    }
  });
});

describe("the history file", () => {
  const first = point(0, { a: "p", b: "f" });
  const second = point(1, { a: "p" });

  it("is one JSON line a run and reads back as the points", () => {
    const text = serializeHistory([first, second]);
    expect(text.split("\n")).toHaveLength(3);
    expect(text.endsWith("\n")).toBe(true);
    expect(parseHistory(text)).toEqual([first, second]);
  });

  it("ignores blank lines, and an empty file is an empty history", () => {
    expect(parseHistory("")).toEqual([]);
    expect(parseHistory(`\n${JSON.stringify(first)}\n\n`)).toEqual([first]);
    expect(serializeHistory([])).toBe("");
  });

  it("ignores a field it does not know, so a later line can add one", () => {
    const read = readHistoryPoint({ ...first, insights: { size: 3 } });
    expect(read).toEqual(first);
  });

  it("says which line is wrong, and why", () => {
    const text = `${JSON.stringify(first)}\nnot json\n`;
    expect(() => parseHistory(text)).toThrowError(/line 2 is not JSON/);
    const bad = JSON.stringify({ ...first, scenarios: { a: ["zz", 1] } });
    expect(() => parseHistory(bad)).toThrowError(
      /line 1: scenarios\["a"\] is not \[status code, duration, attempts\?\]/
    );
    expect(() => parseHistory("[]")).toThrowError(/not a JSON object/);
    expect(() =>
      parseHistory(JSON.stringify({ ...first, at: "x" }))
    ).toThrowError(/at is missing/);
  });

  it("tells another version from a line that is wrong", () => {
    for (const version of [2, undefined, "1"]) {
      const line = JSON.stringify({ ...first, version });
      try {
        parseHistory(line);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(HistoryReadError);
        expect((error as HistoryReadError).reason).toBe("version");
        expect((error as Error).message).toMatch(/line 1:/);
      }
    }
    try {
      parseHistory("{}");
    } catch (error) {
      expect((error as HistoryReadError).reason).toBe("version");
    }
  });
});

describe("mergeHistory", () => {
  it("adds a point in the order of the times", () => {
    const merged = mergeHistory([point(0, {}), point(2, {})], point(1, {}));
    expect(merged.map((p) => p.id)).toEqual(["run-0", "run-1", "run-2"]);
  });

  it("replaces a point with the same id and time, so a run is recorded once", () => {
    const again = { ...point(1, { a: "f" }), durationMs: 5 };
    const merged = mergeHistory([point(0, {}), point(1, { a: "p" })], again);
    expect(merged).toHaveLength(2);
    expect(merged[1]?.scenarios.a?.[0]).toBe("f");
  });

  it("keeps two runs that share an id but not a start", () => {
    const merged = mergeHistory([point(0, {}, "same")], point(1, {}, "same"));
    expect(merged).toHaveLength(2);
  });

  it("keeps the newest N points", () => {
    let history: HistoryPoint[] = [];
    for (let at = 0; at < 8; at++) {
      history = mergeHistory(history, point(at, {}), 5);
    }
    expect(history.map((p) => p.id)).toEqual([
      "run-3",
      "run-4",
      "run-5",
      "run-6",
      "run-7",
    ]);
  });

  it("drops the oldest, not the one that was just added, when the new run is the oldest", () => {
    const merged = mergeHistory([point(5, {}), point(6, {})], point(1, {}), 2);
    expect(merged.map((p) => p.id)).toEqual(["run-5", "run-6"]);
  });
});

describe("historyBefore", () => {
  const ids = (points: HistoryPoint[]) => points.map((p) => p.id);

  it("is the runs before the run, then the run, last", () => {
    const history = historyBefore(
      [point(3, {}), point(1, {}), point(2, {})],
      point(4, {})
    );
    expect(ids(history)).toEqual(["run-1", "run-2", "run-3", "run-4"]);
  });

  it("leaves out runs that started after it, and keeps it last", () => {
    const history = historyBefore(
      [point(1, {}), point(5, {}), point(6, {})],
      point(3, {})
    );
    expect(ids(history)).toEqual(["run-1", "run-3"]);
  });

  it("keeps the run when the limit is smaller than the runs before it", () => {
    const before = [0, 1, 2, 3, 4].map((at) => point(at, {}));
    expect(ids(historyBefore(before, point(9, {}), 3))).toEqual([
      "run-3",
      "run-4",
      "run-9",
    ]);
    expect(ids(historyBefore(before, point(9, {}), 1))).toEqual(["run-9"]);
  });

  it("does not count a copy of the run itself as a run before it", () => {
    const history = historyBefore(
      [point(1, {}), point(2, { a: "p" })],
      point(2, { a: "f" })
    );
    expect(ids(history)).toEqual(["run-1", "run-2"]);
    expect(history[1]?.scenarios.a?.[0]).toBe("f");
  });

  it("does not let a newer passing run end a failing streak", () => {
    const fails = [1, 2, 3].map((at) => point(at, { k: "f" }));
    const shown = historyBefore(
      [...fails, point(9, { k: "p" })],
      point(4, { k: "f" })
    );
    const series = buildSeries(shown).get("k");
    expect(series?.codes).toBe("ffff");
    expect(flakiness(series as Series).failingFor).toBe(4);
  });
});

describe("forReport", () => {
  it("leaves out scenarios the run no longer has", () => {
    const points = forReport([point(0, { a: "p", gone: "f" })], new Set(["a"]));
    expect(Object.keys(points[0]?.scenarios ?? {})).toEqual(["a"]);
  });
});

describe("buildSeries", () => {
  it("lines the scenarios up on the runs, with a dash where one was not in a run", () => {
    const series = buildSeries([
      point(0, { a: "p" }),
      point(1, { a: "f", b: "p" }),
      point(2, { b: ["p", 3] }),
    ]);
    expect(series.get("a")?.codes).toBe("pf-");
    expect(series.get("b")?.codes).toBe("-pp");
    expect(series.get("b")?.attempts).toEqual([1, 1, 3]);
    expect(series.get("a")?.durations).toEqual([10, 10, 0]);
  });
});

describe("flakiness", () => {
  it("counts the changes between pass and fail", () => {
    expect(flakyOf("ppfppf")).toMatchObject({
      runs: 6,
      failures: 2,
      flips: 3,
      flaky: true,
    });
  });

  it("is not flaky for one change: it broke once, or it was fixed once", () => {
    expect(flakyOf("pppff")).toMatchObject({ flips: 1, flaky: false });
    expect(flakyOf("ffppp")).toMatchObject({ flips: 1, flaky: false });
  });

  it("is flaky at two changes, however many runs there are", () => {
    expect(flakyOf("pfp")).toMatchObject({ flips: 2, flaky: true });
    expect(flakyOf("ppppppppf").flaky).toBe(false);
    expect(flakyOf("pppppppppf")).toMatchObject({ flips: 1, flaky: false });
    expect(flakyOf("pppppfppp")).toMatchObject({ flips: 2, flaky: true });
  });

  it("does not count a scenario that was not in a run, or was pending or skipped, as a change", () => {
    expect(flakyOf("p-p-p")).toMatchObject({ runs: 3, flips: 0 });
    expect(flakyOf("pnsp")).toMatchObject({ runs: 2, flips: 0 });
    expect(flakyOf("pnf")).toMatchObject({ runs: 2, flips: 1 });
  });

  it("counts a scenario that ends with no verdict as failing the run", () => {
    expect(flakyOf("pipi")).toMatchObject({ failures: 2, flips: 3 });
  });

  it("counts a run that passed after a failed attempt as a fail and a pass", () => {
    expect(flakyOf("pr")).toMatchObject({ retried: 1, flips: 2, flaky: true });
    expect(flakyOf("ppp").retried).toBe(0);
  });

  it("says how long it has been failing, stepping over runs it was not in", () => {
    expect(flakyOf("ppff").failingFor).toBe(2);
    expect(flakyOf("pf-f").failingFor).toBe(2);
    expect(flakyOf("fffp").failingFor).toBeUndefined();
    expect(flakyOf("pfn").failingFor).toBeUndefined();
    expect(flakyOf("pp").failingFor).toBeUndefined();
  });

  it("says where it last passed", () => {
    expect(flakyOf("ppfpff").lastPass).toBe(3);
    expect(flakyOf("fff").lastPass).toBeUndefined();
  });
});

describe("historyNote", () => {
  it("says a failure is new when the run before passed", () => {
    expect(historyNote(flakyOf("pppf"))).toBe("new since last run");
  });

  it("says how long a failure has lasted", () => {
    expect(historyNote(flakyOf("pfff"))).toBe("failing for 3 runs");
    expect(historyNote(flakyOf("fff"))).toBe("failing for 3 runs");
  });

  it("has no note for a scenario that is not failing, or that has nothing earlier to compare with", () => {
    expect(historyNote(flakyOf("ppp"))).toBeUndefined();
    expect(historyNote(flakyOf("f"))).toBeUndefined();
    expect(historyNote(flakyOf("-f"))).toBeUndefined();
  });
});

describe("trend", () => {
  it("is the pass rate, the failed count and the duration in seconds, run by run", () => {
    const points = [
      { ...point(0, {}), totals: { passed: 3, failed: 1 }, durationMs: 4000 },
      { ...point(1, {}), totals: { passed: 4 }, durationMs: 2500 },
    ];
    expect(trend(points)).toEqual({
      at: points.map((p) => p.at),
      passRate: [75, 100],
      failed: [1, 0],
      duration: [4, 2.5],
    });
    expect(passRateOf({})).toBe(0);
  });
});

describe("markFlaky", () => {
  const run = fixtureRun("all-features.ndjson");
  const key = run.scenarios[0]?.key ?? "";

  it("marks a scenario the history calls flaky, and no other", () => {
    const marked = markFlaky(run, [
      point(0, { [key]: "p" }),
      point(1, { [key]: "f" }),
      point(2, { [key]: "p" }),
    ]);
    expect(marked.scenarios[0]?.marks).toEqual([
      { kind: "flaky", flips: 2, runs: 3 },
    ]);
    expect(
      marked.scenarios
        .slice(1)
        .every((s) => s.marks.every((m) => m.kind !== "flaky"))
    ).toBe(true);
  });

  it("keeps a scenario's other marks, and leaves the run alone with fewer than two points", () => {
    const retried = run.scenarios.find((s) => s.name === "Retried and passed");
    const marked = markFlaky(run, [
      point(0, { [retried?.key ?? ""]: "f" }),
      point(1, { [retried?.key ?? ""]: ["p", 2] }),
    ]);
    const found = marked.scenarios.find((s) => s.name === "Retried and passed");
    expect(found?.marks.map((m) => m.kind)).toEqual([
      "passed-on-retry",
      "flaky",
    ]);
    expect(markFlaky(run, [point(0, {})])).toBe(run);
  });
});

describe("a scenario's identity in the history", () => {
  const ID_FIELDS = new Set([
    "id",
    "pickleId",
    "pickleStepId",
    "testCaseId",
    "testCaseStartedId",
    "testStepId",
    "testStepIds",
    "astNodeIds",
    "stepIds",
    "stepDefinitionId",
    "stepDefinitionIds",
    "hookId",
    "testRunStartedId",
    "testRunHookStartedId",
  ]);
  const moveId = (value: unknown): unknown =>
    typeof value === "string" && /^\d+$/.test(value)
      ? String(Number(value) + 1000)
      : Array.isArray(value)
      ? value.map(moveId)
      : value;
  /** The same stream as a shard would write it: every id different, and every line of a feature file moved down. */
  const moved = (value: unknown, lines: number): unknown => {
    if (Array.isArray(value)) {
      return value.map((item) => moved(item, lines));
    }
    if (typeof value !== "object" || value === null) {
      return value;
    }
    return Object.fromEntries(
      Object.entries(value).map(([name, inner]) => [
        name,
        ID_FIELDS.has(name)
          ? moveId(inner)
          : name === "line" && typeof inner === "number"
          ? inner + lines
          : moved(inner, lines),
      ])
    );
  };
  const a = fixtureRun("all-features.ndjson");
  const b = readRun(
    fixtureEnvelopes("all-features.ndjson").map(
      (envelope) => moved(envelope, 40) as never
    )
  );

  it("is the same when every id in the stream is different and every scenario has moved", () => {
    expect(b.scenarios.map((scenario) => scenario.line)).toEqual(
      a.scenarios.map((scenario) => scenario.line + 40)
    );
    expect(b.scenarios.map((scenario) => scenario.id)).not.toEqual(
      a.scenarios.map((scenario) => scenario.id)
    );
    expect(b.scenarios.map((scenario) => scenario.key)).toEqual(
      a.scenarios.map((scenario) => scenario.key)
    );
    expect(toHistoryPoint(b).scenarios).toEqual(toHistoryPoint(a).scenarios);
  });

  it("keys an outline's example by its row: the same row keeps its key, and rows differ", () => {
    const rows = a.scenarios.filter((scenario) => scenario.outlineName);
    expect(rows.map((row) => row.params)).toEqual([
      { method: "visa", receipt: "VISA 01" },
      { method: "mastercard", receipt: "MC 02" },
    ]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
    // The key is the outline's own hash and the hash of the row's cells: no line is in it.
    const [visa] = rows;
    expect(visa?.key).toBe(
      scenarioKey(
        visa?.uri ?? "",
        "Pay by <method>",
        visa?.tags ?? [],
        visa?.params
      )
    );
  });

  it("is the hash of the file and the name, and an @id: tag replaces them", () => {
    const plain = scenarioKey("features/a.feature", "Pay", []);
    expect(scenarioKey("features/b.feature", "Pay", [])).not.toBe(plain);
    expect(scenarioKey("features/a.feature", "Pay again", [])).not.toBe(plain);
    const tagged = scenarioKey("features/a.feature", "Pay", ["@id:orders-pay"]);
    expect(
      scenarioKey("features/z.feature", "Renamed", ["@id:orders-pay"])
    ).toBe(tagged);
  });

  it("is made from the redacted run, so a name that holds a secret leaves no trace in a point", () => {
    const secret = "Bearer abcdefghijklmnop123456";
    const envelopes = JSON.parse(
      JSON.stringify(fixtureEnvelopes("all-features.ndjson")).replaceAll(
        "Order a flat white",
        `Order with ${secret}`
      )
    );
    const point = toHistoryPoint(readRun(redactEnvelopes(envelopes)));
    expect(JSON.stringify(point)).not.toContain("abcdefghijklmnop123456");
    expect(JSON.stringify(point)).not.toContain("Order with");
  });
});

describe("coverage in the history", () => {
  /** A spec of `ops` operations in areas of ten, of which the first `called` were called. */
  const doc = (
    name: string,
    ops: number,
    called: number,
    file = `${name}.coverage.json`
  ): CoverageDoc => {
    const operations = Array.from(
      { length: ops },
      (_, at): OperationCoverage => ({
        id: `${name}${at}`,
        method: "GET",
        path: `/area${Math.floor(at / 10)}`,
        tags: [],
        deprecated: false,
        state: at < called ? "full" : "not-hit",
        exchanges: at < called ? 1 : 0,
        scenarios: at < called ? 1 : 0,
        statuses: [
          { status: "200", covered: at < called, exchanges: 0, seen: [] },
        ],
        undeclaredStatuses: [],
      })
    );
    return { file, spec: { name }, operations } as unknown as CoverageDoc;
  };
  const run = fixtureRun("all-features.ndjson");

  it("records, per spec, the operations called in the areas the run touched, over the operations of those areas", () => {
    // 30 operations in three areas, the first five called: only the first area was touched.
    const found = toHistoryPoint(run, [doc("library", 30, 5)]);
    expect(found.coverage).toEqual({ "library": [5, 10] });
  });

  it("records a small spec's whole figure, and tells two specs of one name apart by file", () => {
    const found = toHistoryPoint(run, [
      doc("api", 4, 3, "a.coverage.json"),
      doc("api", 4, 1, "b.coverage.json"),
    ]);
    expect(found.coverage).toEqual({
      "api (a.coverage.json)": [3, 4],
      "api (b.coverage.json)": [1, 4],
    });
  });

  it("has no coverage field when the report has no coverage document", () => {
    expect(toHistoryPoint(run)).not.toHaveProperty("coverage");
    expect(toHistoryPoint(run, [])).not.toHaveProperty("coverage");
  });

  it("is written to the file and read back, and a point without it still reads", () => {
    const withCoverage = {
      ...point(0, { a: "p" }),
      coverage: { "library": [5, 10] as [number, number] },
    };
    expect(parseHistory(serializeHistory([withCoverage]))).toEqual([
      withCoverage,
    ]);
    expect(readHistoryPoint(point(1, { a: "p" }))).not.toHaveProperty(
      "coverage"
    );
  });

  it("refuses a coverage field that is not a figure per spec", () => {
    const bad = (coverage: unknown) =>
      readHistoryPoint({ ...point(0, { a: "p" }), coverage });
    expect(() => bad([1, 2])).toThrow(HistoryReadError);
    expect(() => bad({ a: [1] })).toThrow(HistoryReadError);
    expect(() => bad({ a: ["1", 2] })).toThrow(/coverage/);
  });

  describe("coverageTrend", () => {
    const at = (minute: number, figure?: [number, number]) => ({
      ...point(minute, { a: "p" }),
      ...(figure === undefined ? {} : { coverage: { spec: figure } }),
    });

    it("is the share called of each run that has the spec, oldest first, and the change since the run before", () => {
      const found = coverageTrend(
        [at(0, [4, 10]), at(1, [5, 10]), at(2, [6, 10])],
        "spec"
      );
      expect(found?.percents).toEqual([40, 50, 60]);
      expect(found?.delta).toBe(10);
    });

    it("rounds the change to whole points, as the headline does", () => {
      const found = coverageTrend([at(0, [1, 3]), at(1, [2, 3])], "spec");
      // 33% to 67%
      expect(found?.delta).toBe(34);
    });

    it("skips a run with no figure for the spec (one built before the history kept it)", () => {
      const found = coverageTrend(
        [at(0), at(1, [5, 10]), at(2), at(3, [6, 10])],
        "spec"
      );
      expect(found?.percents).toEqual([50, 60]);
    });

    it("has no line with fewer than two runs, or no history at all", () => {
      expect(coverageTrend([], "spec")).toBeUndefined();
      expect(coverageTrend([at(0, [5, 10])], "spec")).toBeUndefined();
      expect(coverageTrend([at(0), at(1, [5, 10])], "spec")).toBeUndefined();
      expect(
        coverageTrend([at(0, [5, 10]), at(1, [5, 10])], "another")
      ).toBeUndefined();
    });

    it("skips a run whose spec had nothing to cover", () => {
      expect(
        coverageTrend([at(0, [0, 0]), at(1, [5, 10])], "spec")
      ).toBeUndefined();
    });
  });
});
