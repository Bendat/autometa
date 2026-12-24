/** Which iterations of a load are kept in full (design performance-mode PF22). */
import type { ScenarioView } from "@autometa/messages/view";
import { describe, expect, it, vi } from "vitest";

import { LatencyHistogram } from "./histogram";
import { EXEMPLAR_LIMITS, ExemplarReservoir, pickExemplars, type ExemplarCandidate, type ExemplarFacts } from "./exemplars";

const view = (name = "Order a coffee"): ScenarioView => ({
  version: 1,
  feature: { keyword: "Feature", name: "Café" },
  keyword: "Scenario",
  name,
  tags: [],
  attempts: [{ attempt: 0, status: "passed", items: [], logs: [] }],
});

let started = 0;
const facts = (latencyMs: number, more: Partial<ExemplarFacts> = {}): ExemplarFacts => {
  started += 1;
  return {
    scenario: "Café › Order a coffee",
    group: "default",
    worker: 1,
    vu: 1,
    intendedMs: started,
    startMs: started,
    latencyMs,
    serviceMs: latencyMs,
    outcome: more.errorGroup === undefined ? "passed" : "failed",
    ...more,
  };
};

const failed = (latencyMs: number, errorGroup = "Error: till closed") => facts(latencyMs, { errorGroup });

const ORDER = "orders.feature#Café › Order a coffee";

const offerAll = (reservoir: ExemplarReservoir, all: readonly ExemplarFacts[], id = ORDER): void => {
  for (const each of all) reservoir.offer(id, each, view);
};

const p50 = (ms: number) => () => ms;

const summarised = (picked: ReturnType<typeof pickExemplars>) =>
  picked.map(({ kind, exemplar }) => `${kind} ${exemplar.latencyMs}${exemplar.errorGroup ? ` ${exemplar.errorGroup}` : ""}`);

describe("the exemplar reservoir", () => {
  it("does not work the running median out again for every iteration", () => {
    const percentile = vi.spyOn(LatencyHistogram.prototype, "percentile");
    const reservoir = new ExemplarReservoir();
    offerAll(reservoir, Array.from({ length: 5000 }, (_, at) => facts(10 + (at % 50))));
    expect(percentile.mock.calls.length).toBeLessThan(500);
    percentile.mockRestore();
    // Asked for, it is of every iteration offered.
    expect(reservoir.medianOf(ORDER)).toBeGreaterThan(30);
    expect(reservoir.medianOf(ORDER)).toBeLessThan(40);
  });

  it("keeps the three slowest, the first three failures of each error group and a typical one", () => {
    const reservoir = new ExemplarReservoir();
    offerAll(reservoir, [
      facts(10),
      failed(3),
      facts(90),
      failed(4, "Error: out of beans"),
      facts(11),
      facts(80),
      failed(5),
      facts(12),
      failed(6),
      failed(7),
      facts(70),
      facts(60),
      facts(13),
    ]);
    expect(summarised(pickExemplars(reservoir.candidates(), p50(11)))).toEqual([
      "slowest 90",
      "slowest 80",
      "slowest 70",
      "failed 3 Error: till closed",
      "failed 5 Error: till closed",
      "failed 6 Error: till closed",
      "failed 4 Error: out of beans",
      "typical 11",
    ]);
  });

  it("keeps a slow failure once, as slowest with its error group", () => {
    const reservoir = new ExemplarReservoir();
    offerAll(reservoir, [failed(500), facts(10), facts(11), facts(12), facts(13)]);
    expect(summarised(pickExemplars(reservoir.candidates(), p50(11)))).toEqual([
      "slowest 500 Error: till closed",
      "slowest 13",
      "slowest 12",
      "typical 11",
    ]);
  });

  it("builds a view only for an iteration it keeps, and holds a bounded number however many it is offered", () => {
    const reservoir = new ExemplarReservoir();
    const build = vi.fn(view);
    let most = 0;
    // Latencies spread over 1..1000 in no order, one in seven of them failing with one of 40 errors.
    for (let n = 0; n < 5000; n += 1) {
      const latency = 1 + ((n * 7919) % 1000);
      const each = n % 7 === 0 ? failed(latency, `Error: ${n % 280}`) : facts(latency);
      reservoir.offer(ORDER, each, build);
      most = Math.max(most, reservoir.size);
    }
    const { slowest, failedPerGroup, groupsPerScenario, typicalCandidates } = EXEMPLAR_LIMITS;
    expect(most).toBeLessThanOrEqual(slowest + failedPerGroup * groupsPerScenario + typicalCandidates);
    expect(reservoir.candidates()).toHaveLength(reservoir.size);
    expect(build.mock.calls.length).toBeLessThan(200);
  });

  it("keeps candidates near the running median, so the typical one is close to the load's p50", () => {
    const reservoir = new ExemplarReservoir();
    // The load warms up: early iterations are slow, the rest are about 20 ms.
    for (let n = 0; n < 2000; n += 1) reservoir.offer(ORDER, facts(n < 100 ? 200 + n : 15 + ((n * 37) % 11)), view);
    const [typical] = pickExemplars(reservoir.candidates(), p50(20)).filter(({ kind }) => kind === "typical");
    expect(Math.abs((typical?.exemplar.latencyMs ?? 0) - 20)).toBeLessThanOrEqual(1);
  });

  it("keeps nothing of an iteration whose view cannot be built", () => {
    const reservoir = new ExemplarReservoir();
    reservoir.offer(ORDER, facts(10), () => undefined);
    expect(reservoir.candidates()).toEqual([]);
  });
});

describe("picking exemplars across workers", () => {
  const worker = (number: number, all: readonly Partial<ExemplarFacts>[]): readonly ExemplarCandidate[] => {
    const reservoir = new ExemplarReservoir();
    offerAll(
      reservoir,
      all.map((each) => facts(each.latencyMs as number, { worker: number, ...each }))
    );
    return reservoir.candidates();
  };

  it("takes the slowest and the earliest failures of both, and one typical", () => {
    const one = worker(1, [
      { latencyMs: 100, startMs: 1 },
      { latencyMs: 30, startMs: 2 },
      { latencyMs: 5, startMs: 40, errorGroup: "Error: closed" },
      { latencyMs: 6, startMs: 50, errorGroup: "Error: closed" },
      { latencyMs: 21, startMs: 60 },
    ]);
    const two = worker(2, [
      { latencyMs: 90, startMs: 3 },
      { latencyMs: 80, startMs: 4 },
      { latencyMs: 7, startMs: 10, errorGroup: "Error: closed" },
      { latencyMs: 8, startMs: 45, errorGroup: "Error: closed" },
      { latencyMs: 19, startMs: 70 },
    ]);
    const picked = pickExemplars([...one, ...two], p50(20));
    expect(picked.map(({ kind, exemplar }) => `${kind} ${exemplar.latencyMs} w${exemplar.worker}`)).toEqual([
      "slowest 100 w1",
      "slowest 90 w2",
      "slowest 80 w2",
      "failed 7 w2",
      "failed 5 w1",
      "failed 8 w2",
      "typical 21 w1",
    ]);
  });

  it("is bounded per load by a count, keeping every scenario's first of each before any second", () => {
    const reservoir = new ExemplarReservoir();
    for (let scenario = 0; scenario < 40; scenario += 1) {
      const id = `s${scenario}`;
      for (let n = 0; n < 60; n += 1) {
        const each = n % 2 === 0 ? failed(n, `Error: ${n % 10}`) : facts(n);
        reservoir.offer(id, { ...each, scenario: id }, view);
      }
    }
    const picked = pickExemplars(reservoir.candidates(), p50(30));
    expect(picked).toHaveLength(EXEMPLAR_LIMITS.perLoad);
    // Rank by rank: every scenario has its slowest and the first failure of each of its five error groups.
    for (let scenario = 0; scenario < 40; scenario += 1) {
      const mine = picked.filter(({ exemplar }) => exemplar.scenario === `s${scenario}`);
      expect(mine.filter(({ kind }) => kind === "slowest").length).toBeGreaterThanOrEqual(1);
      expect(new Set(mine.flatMap(({ exemplar }) => exemplar.errorGroup ?? [])).size).toBe(5);
    }
    // And one scenario's entries are together, in the order its candidates were first offered.
    expect([...new Set(picked.map(({ exemplar }) => exemplar.scenario))]).toEqual(Array.from({ length: 40 }, (_, at) => `s${at}`));
  });

  it("is bounded per load by the bytes of what it keeps", () => {
    const reservoir = new ExemplarReservoir();
    const big = () => view("x".repeat(100_000));
    for (let scenario = 0; scenario < 40; scenario += 1) {
      for (let n = 0; n < 3; n += 1) reservoir.offer(`s${scenario}`, { ...facts(n), scenario: `s${scenario}` }, big);
    }
    const picked = pickExemplars(reservoir.candidates(), p50(1));
    const bytes = Buffer.byteLength(JSON.stringify(picked.map(({ kind, exemplar }) => ({ ...exemplar, kind }))));
    expect(picked.length).toBeGreaterThan(10);
    expect(bytes).toBeLessThanOrEqual(EXEMPLAR_LIMITS.bytesPerLoad + 1);
  });
});

describe("the reservoir's byte budget, while the load runs", () => {
  /** About 1 KB a candidate, so a budget counts them. */
  const big = () => view("n".repeat(800));
  const scenario = (n: number) => `orders.feature#Scenario ${n}`;
  const held = (reservoir: ExemplarReservoir, id: string) =>
    reservoir
      .candidates()
      .filter((candidate) => candidate.id === id)
      .map(({ exemplar }) => exemplar.latencyMs)
      .sort((a, b) => b - a);
  const heldBytes = (reservoir: ExemplarReservoir) =>
    reservoir.candidates().reduce((sum, { exemplar }) => sum + Buffer.byteLength(JSON.stringify(exemplar)), 0);

  it("evicts the lowest ranked first, so every scenario keeps its slowest one and its first failures", () => {
    // Room for eight and a half.
    const one = Buffer.byteLength(JSON.stringify({ ...failed(950), view: big() }));
    const bytes = Math.floor(one * 8.5);
    const reservoir = new ExemplarReservoir({ bytes });
    for (let n = 0; n < 4; n += 1) {
      for (const each of [failed(5), facts(900), facts(800), facts(700), facts(10), facts(11), facts(12)]) {
        reservoir.offer(scenario(n), each, big);
      }
    }
    for (let n = 0; n < 4; n += 1) {
      for (const each of [failed(6), facts(950), facts(850), facts(750)]) reservoir.offer(scenario(n), each, big);
    }
    expect(heldBytes(reservoir)).toBeLessThanOrEqual(bytes);
    // Eight firsts fit (each scenario's slowest and its first failure), and no one's second or typical one.
    for (let n = 0; n < 4; n += 1) expect(held(reservoir, scenario(n))).toContain(950);
    expect(reservoir.candidates().filter(({ exemplar }) => exemplar.errorGroup !== undefined)).toHaveLength(4);
    expect(held(reservoir, scenario(0))).not.toContain(750);
  });

  it("does not build again for a place it has evicted", () => {
    const reservoir = new ExemplarReservoir({ bytes: 3000 });
    const build = vi.fn(big);
    for (let n = 0; n < 500; n += 1) reservoir.offer(scenario(n % 2), facts(100 + n), build);
    // Every iteration is its scenario's slowest so far: each replaces the one kept, and nothing else is built for.
    expect(heldBytes(reservoir)).toBeLessThanOrEqual(3000);
    expect(build.mock.calls.length).toBeLessThanOrEqual(510);
    const before = build.mock.calls.length;
    // As typical as can be, but the typical one's place was given up, and it is not the slowest.
    for (let n = 0; n < 100; n += 1) reservoir.offer(scenario(0), facts(reservoir.medianOf(scenario(0)) as number), build);
    expect(build.mock.calls.length).toBe(before);
  });

  it("keeps a copy of what it was given, so a candidate holds none of the strings its view was cut from", () => {
    const reservoir = new ExemplarReservoir();
    const built = view();
    reservoir.offer(ORDER, facts(10), () => built);
    const [candidate] = reservoir.candidates();
    expect(candidate?.exemplar.view).toEqual(built);
    expect(candidate?.exemplar.view).not.toBe(built);
  });
});
