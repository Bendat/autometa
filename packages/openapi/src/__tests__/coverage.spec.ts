import { describe, expect, it } from "vitest";

import { computeCoverage, loadSpec, renderCoverageMarkdown, type CoverageExchange, type CoverageObservation } from "../index";

import { useTempFiles } from "./helpers";

const tempFiles = useTempFiles();

/** A small cafe: five operations, with codes, a class, and a `default`. */
const CAFE = `openapi: 3.0.3
info: { title: Cafe, version: '2.1.0' }
paths:
  /orders:
    get:
      operationId: listOrders
      tags: [orders]
      responses:
        '200': { description: ok }
    post:
      operationId: createOrder
      tags: [orders]
      responses:
        '201': { description: created }
        '400': { description: bad }
        '4XX': { description: other client errors }
        default: { description: anything else }
  /orders/{orderId}:
    parameters: [{ name: orderId, in: path, required: true, schema: { type: string } }]
    get:
      operationId: getOrder
      tags: [orders]
      responses:
        '200': { description: ok }
        '404': { description: gone }
    delete:
      operationId: cancelOrder
      deprecated: true
      responses:
        '204': { description: cancelled }
  /health:
    get:
      operationId: getHealth
      responses:
        default: { description: always }
`;

const load = async () => loadSpec("cafe.yaml", { cwd: tempFiles({ "cafe.yaml": CAFE }), name: "cafe" });

const seen = (
  spec: { hash: string },
  operationId: string,
  status: number | undefined,
  extra: Partial<CoverageExchange> = {},
  scenario: string | undefined = "Scenario A"
): CoverageObservation => ({
  exchange: {
    method: "GET",
    spec: "cafe",
    specHash: spec.hash,
    operationId,
    match: "matched",
    ...(status !== undefined ? { status } : {}),
    ...extra,
  },
  ...(scenario ? { scenario: { name: scenario, uri: "features/orders.feature" } } : {}),
});

describe("computeCoverage", () => {
  it("counts one condition per operation and one per declared status, with 4XX once and default never", async () => {
    const spec = await load();
    const report = computeCoverage(spec, []);

    // 5 operations; statuses: listOrders 1, createOrder 3 (201, 400, 4XX), getOrder 2, cancelOrder 1, getHealth 0.
    expect(report.measures.operations).toEqual({ covered: 0, total: 5, percent: 0 });
    expect(report.measures.statuses).toEqual({ covered: 0, total: 7, percent: 0 });
    expect(report.operations.map((entry) => [entry.id, entry.state, entry.statuses.map((status) => status.status)])).toEqual([
      ["listOrders", "not-hit", ["200"]],
      ["createOrder", "not-hit", ["201", "400", "4XX"]],
      ["getOrder", "not-hit", ["200", "404"]],
      ["cancelOrder", "not-hit", ["204"]],
      ["getHealth", "not-hit", []],
    ]);
  });

  it("marks an operation full, partial or not hit, and covers a class by any status in it", async () => {
    const spec = await load();
    const report = computeCoverage(spec, [
      seen(spec, "listOrders", 200),
      seen(spec, "createOrder", 201),
      seen(spec, "createOrder", 409),
      seen(spec, "getHealth", 503),
      seen(spec, "getOrder", 200),
    ]);

    const byId = Object.fromEntries(report.operations.map((entry) => [entry.id, entry]));
    expect(byId.listOrders?.state).toBe("full");
    // 201 and 4XX seen (409), 400 not seen.
    expect(byId.createOrder?.state).toBe("partial");
    expect(byId.createOrder?.statuses).toEqual([
      { status: "201", covered: true, exchanges: 1, seen: [201] },
      { status: "400", covered: false, exchanges: 0, seen: [] },
      { status: "4XX", covered: true, exchanges: 1, seen: [409] },
    ]);
    // Only `default` is declared: any status is declared, and a hit is a full operation.
    expect(byId.getHealth?.state).toBe("full");
    expect(byId.getHealth?.undeclaredStatuses).toEqual([]);
    expect(byId.getOrder?.state).toBe("partial");
    expect(byId.cancelOrder?.state).toBe("not-hit");
    expect(report.measures.operations).toEqual({ covered: 4, total: 5, percent: 80 });
    // listOrders 200, createOrder 201 + 4XX, getOrder 200 = 4 of 7.
    expect(report.measures.statuses).toEqual({ covered: 4, total: 7, percent: 57.1 });
  });

  it("counts a status that has its own condition and falls in a declared class under both", async () => {
    const spec = await load();
    const report = computeCoverage(spec, [seen(spec, "createOrder", 400)]);

    const statuses = report.operations.find((entry) => entry.id === "createOrder")?.statuses;
    expect(statuses?.map((entry) => [entry.status, entry.covered])).toEqual([["201", false], ["400", true], ["4XX", true]]);
  });

  it("counts an exchange that got no response as a hit on the operation, and on no status", async () => {
    const spec = await load();
    const report = computeCoverage(spec, [seen(spec, "listOrders", undefined)]);

    const list = report.operations.find((entry) => entry.id === "listOrders");
    expect(list).toMatchObject({ state: "partial", exchanges: 1 });
    expect(list?.statuses[0]?.covered).toBe(false);
  });

  it("reports a status the operation does not declare as a finding, unless it has a default", async () => {
    const spec = await load();
    const report = computeCoverage(spec, [
      seen(spec, "listOrders", 500, {}, "Scenario A"),
      seen(spec, "listOrders", 500, {}, "Scenario B"),
      seen(spec, "createOrder", 500),
    ]);

    expect(report.findings.map((finding) => finding.kind)).toEqual(["undeclared-status"]);
    expect(report.findings[0]).toMatchObject({ operationId: "listOrders", status: 500, exchanges: 2 });
    expect(report.operations.find((entry) => entry.id === "listOrders")?.undeclaredStatuses).toEqual([{ status: 500, exchanges: 2 }]);
  });

  it("reports undocumented exchanges grouped by method and template, with the steps and scenarios", async () => {
    const spec = await load();
    const undocumented = (method: string, step: string, scenario: string, template?: string): CoverageObservation => ({
      exchange: { method, spec: "cafe", specHash: spec.hash, match: "undocumented", status: 200, step: { text: step }, ...(template ? { template } : {}) },
      scenario: { name: scenario, uri: "features/orders.feature" },
    });
    const report = computeCoverage(spec, [
      undocumented("delete", "I wipe the day", "Closing", undefined),
      undocumented("DELETE", "I wipe the day", "Closing", undefined),
      undocumented("GET", "I read the events", "Events", "/orders/{orderId}/events"),
    ]);

    expect(report.findings).toEqual([
      {
        kind: "undocumented",
        method: "DELETE",
        exchanges: 2,
        scenarios: [{ name: "Closing", uri: "features/orders.feature" }],
        steps: ["I wipe the day"],
      },
      {
        kind: "undocumented",
        method: "GET",
        template: "/orders/{orderId}/events",
        exchanges: 1,
        scenarios: [{ name: "Events", uri: "features/orders.feature" }],
        steps: ["I read the events"],
      },
    ]);
    expect(report.inputs).toEqual({ exchanges: 3, scenarios: 2 });
    expect(report.measures.operations.covered).toBe(0);
  });

  it("flags ambiguous matches by operation", async () => {
    const spec = await load();
    const report = computeCoverage(spec, [
      seen(spec, "getOrder", 200, { ambiguous: true, template: "/orders/{orderId}" }),
      seen(spec, "getOrder", 200, { ambiguous: true, template: "/orders/{orderId}" }, "Scenario B"),
    ]);

    expect(report.findings).toEqual([
      {
        kind: "ambiguous",
        operationId: "getOrder",
        template: "/orders/{orderId}",
        exchanges: 2,
        scenarios: [
          { name: "Scenario A", uri: "features/orders.feature" },
          { name: "Scenario B", uri: "features/orders.feature" },
        ],
      },
    ]);
  });

  it("counts a scenario once however many exchanges, attempts, workers or shards reached it", async () => {
    const spec = await load();
    const report = computeCoverage(spec, [
      seen(spec, "listOrders", 200),
      seen(spec, "listOrders", 200),
      seen(spec, "getOrder", 200),
      seen(spec, "listOrders", 200, {}, "Scenario B"),
      seen(spec, "listOrders", 200, {}, undefined),
    ]);

    expect(report.inputs).toEqual({ exchanges: 5, scenarios: 2 });
    expect(report.operations.find((entry) => entry.id === "listOrders")).toMatchObject({ exchanges: 4, scenarios: 2 });
    expect(report.measures.statuses.covered).toBe(2);
  });

  it("merges only records of this spec's hash and says what it left out", async () => {
    const spec = await load();
    const report = computeCoverage(
      spec,
      [
        seen(spec, "listOrders", 200),
        { exchange: { method: "GET", spec: "cafe", specHash: "sha256:old", operationId: "getHealth", match: "matched", status: 200 } },
        { exchange: { method: "GET", spec: "cafe", specHash: "sha256:old", operationId: "getHealth", match: "matched", status: 200 } },
        { exchange: { method: "GET", status: 200 } },
      ],
      { sources: 3 }
    );

    expect(report.inputs).toEqual({ sources: 3, exchanges: 1, scenarios: 1 });
    expect(report.skipped).toEqual({ otherSpecs: [{ spec: "cafe", specHash: "sha256:old", exchanges: 2 }], withoutSpec: 1 });
    expect(report.operations.find((entry) => entry.id === "getHealth")?.state).toBe("not-hit");
  });

  it("is the same whatever order the records arrive in", async () => {
    const spec = await load();
    const records = [seen(spec, "listOrders", 200), seen(spec, "createOrder", 201), seen(spec, "getOrder", 404, {}, "Scenario C")];

    expect(computeCoverage(spec, [...records].reverse())).toEqual(computeCoverage(spec, records));
  });

  it("evaluates thresholds and failOn from the exact ratio, and leaves a measure with nothing to cover alone", async () => {
    const spec = await load();
    const records = [seen(spec, "listOrders", 200), seen(spec, "getOrder", 200), seen(spec, "getHealth", 200), seen(spec, "createOrder", 201)];

    const failing = computeCoverage(spec, records, { gate: { thresholds: { operations: 80, statuses: 40 }, failOn: ["undocumented-operation"] } });
    // 4 of 5 operations is exactly 80%.
    expect(failing.gate).toEqual({ thresholds: { operations: 80, statuses: 40 }, failOn: ["undocumented-operation"], passed: true, failures: [] });

    const withFinding = computeCoverage(spec, [...records, { exchange: { method: "GET", spec: "cafe", specHash: spec.hash, match: "undocumented" } }], {
      gate: { thresholds: { operations: 90, statuses: 60 }, failOn: ["undocumented-operation", "ambiguous-match"] },
    });
    expect(withFinding.gate?.passed).toBe(false);
    expect(withFinding.gate?.failures).toEqual(["operations 80% < 90%", "statuses 42.9% < 60%", "1 undocumented exchange (undocumented-operation)"]);
    expect(computeCoverage(spec, records).gate).toBeUndefined();
  });
});

describe("the spec's x-tagGroups", () => {
  const GROUPED = `${CAFE.replace("info:", "x-tagGroups:\n  - name: Sales\n    tags: [orders, billing]\n  - name: Ops\n    tags: [health]\ninfo:")}`;

  it("are carried into the document, so a reader can group the operations as the spec does", async () => {
    const spec = await loadSpec("cafe.yaml", { cwd: tempFiles({ "cafe.yaml": GROUPED }), name: "cafe" });
    expect(computeCoverage(spec, []).tagGroups).toEqual([
      { name: "Sales", tags: ["orders", "billing"] },
      { name: "Ops", tags: ["health"] },
    ]);
  });

  it("leave the field out when the spec declares none, or declares something that is not a group", async () => {
    const plain = computeCoverage(await load(), []);
    expect(plain).not.toHaveProperty("tagGroups");
    const odd = await loadSpec("cafe.yaml", {
      cwd: tempFiles({ "cafe.yaml": CAFE.replace("info:", "x-tagGroups: nope\ninfo:") }),
      name: "cafe",
    });
    expect(computeCoverage(odd, [])).not.toHaveProperty("tagGroups");
  });
});

describe("a threshold that is exactly met", () => {
  it("passes, whatever floating point makes of the division", async () => {
    // 29 of 50 operations is 58%, and (29 / 50) * 100 is 57.99999999999999.
    const paths = Array.from({ length: 50 }, (_, index) => `  /p${index}:\n    get:\n      operationId: op${index}\n      responses:\n        '200': { description: ok }\n`);
    const spec = await loadSpec("big.yaml", {
      cwd: tempFiles({ "big.yaml": `openapi: 3.0.3\ninfo: { title: Big, version: '1' }\npaths:\n${paths.join("")}` }),
      name: "big",
    });
    const records = Array.from({ length: 29 }, (_, index) => seen(spec, `op${index}`, 200));

    expect(computeCoverage(spec, records, { gate: { thresholds: { operations: 58 } } }).gate).toMatchObject({ passed: true, failures: [] });
    expect(computeCoverage(spec, records, { gate: { thresholds: { operations: 58.1 } } }).gate?.passed).toBe(false);
  });
});

describe("computeCoverage on a large input", () => {
  it("grows linearly with the number of exchanges for one operation", async () => {
    const spec = await load();
    const observations = Array.from({ length: 100_000 }, () => seen(spec, "listOrders", 200));

    const started = performance.now();
    const report = computeCoverage(spec, observations);

    expect(report.operations[0]).toMatchObject({ id: "listOrders", exchanges: 100_000 });
    // Copying the bucket on every hit took tens of seconds at this size; linear takes well under one.
    expect(performance.now() - started).toBeLessThan(15_000);
  }, 60_000);
});

describe("renderCoverageMarkdown", () => {
  it("renders the spec, the measures, one row per operation with its statuses, and the findings", async () => {
    const spec = await load();
    const report = computeCoverage(
      spec,
      [
        seen(spec, "listOrders", 200),
        seen(spec, "createOrder", 201),
        seen(spec, "createOrder", 409),
        seen(spec, "getOrder", 200),
        seen(spec, "getOrder", 500),
        { exchange: { method: "DELETE", spec: "cafe", specHash: spec.hash, match: "undocumented", step: { text: "I wipe the day" } }, scenario: { name: "Closing", uri: "features/closing.feature" } },
      ],
      { sources: 2, gate: { thresholds: { operations: 90 } } }
    );

    const markdown = renderCoverageMarkdown(report).replace(spec.hash, "<hash>");
    expect(markdown).toContain("## API coverage: cafe");
    expect(markdown).toContain("| Operations | 3 | 5 | 60% | 90% FAIL |");
    expect(markdown).toContain("| Statuses | 4 | 7 | 57.1% | - |");
    expect(markdown).toContain("| `listOrders` | `GET /orders` | `200+` | 1 |");
    expect(markdown).toContain("| `createOrder` | `POST /orders` | `201+` `400-` `4XX+` | 1 |");
    expect(markdown).toContain("| `getOrder` | `GET /orders/{orderId}` | `200+` `404-` `500!` | 1 |");
    expect(markdown).toContain("| `cancelOrder` | `DELETE /orders/{orderId}` | not hit | 0 |");
    expect(markdown).toContain("2 runs merged");
    expect(markdown).toContain('- **undocumented** `DELETE` (no path is recorded), 1 exchange, from "Closing" (features/closing.feature), step "I wipe the day"');
    expect(markdown).toContain("- **undeclared status** `getOrder` returned 500, 1 exchange");
    expect(markdown).toContain("**Gate failed:** operations 60% < 90%. Exit code 8.");
  });

  it("escapes backslashes and pipes in names so a table row keeps its cells", async () => {
    const spec = await load();
    const report = computeCoverage(spec, []);
    const [first, ...rest] = report.operations;
    if (first === undefined) throw new Error("the cafe spec has operations");
    const markdown = renderCoverageMarkdown({
      ...report,
      operations: [{ ...first, id: "list|orders", path: "/orders/a\\|b" }, ...rest],
    });

    const row = markdown.split("\n").find((line) => line.includes("list"));
    expect(row).toBe("| `list\\|orders` | `GET /orders/a\\\\\\|b` | not hit | 0 |");
  });

  it("says what it did not count", async () => {
    const spec = await load();
    const report = computeCoverage(spec, [
      { exchange: { method: "GET", specHash: "sha256:old", spec: "cafe" } },
      { exchange: { method: "GET" } },
    ]);

    const markdown = renderCoverageMarkdown(report);
    expect(markdown).toContain("### Not counted");
    expect(markdown).toContain("1 exchange recorded against another version of `cafe`");
    expect(markdown).toContain("1 exchange from clients with no spec are not counted");
  });
});
