/** Which iterations of a load are kept in full (design performance-mode PF22). */
import type { ScenarioView } from "@autometa/messages/view";
import { describe, expect, it, vi } from "vitest";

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
