import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { fixturePath } from "../__tests__/helpers.js";
import {
  COVERAGE_VERSION,
  CoverageReadError,
  readCoverage,
} from "./coverage.js";

const json = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(fixturePath(name), "utf8")) as Record<
    string,
    unknown
  >;

describe("readCoverage, on the document `autometa coverage openapi` wrote", () => {
  const doc = readCoverage(
    json("api-coverage.coverage.json"),
    "cafe.coverage.json"
  );

  it("reads the measures, the operations and their statuses", () => {
    expect(doc.file).toBe("cafe.coverage.json");
    expect(doc.spec).toMatchObject({
      name: "cafe",
      title: "Cafe orders",
      version: "1.0.0",
      source: "specs/cafe.yaml",
    });
    expect(doc.measures.operations).toEqual({
      covered: 3,
      total: 4,
      percent: 75,
    });
    expect(doc.measures.statuses).toEqual({
      covered: 5,
      total: 7,
      percent: 71.4,
    });
    expect(doc.inputs).toEqual({ sources: 1, exchanges: 8, scenarios: 7 });
    expect(doc.operations.map((op) => [op.id, op.state, op.exchanges])).toEqual(
      [
        ["listOrders", "full", 1],
        ["createOrder", "full", 4],
        ["getOrder", "full", 2],
        ["cancelOrder", "not-hit", 0],
      ]
    );
    const create = doc.operations.find((op) => op.id === "createOrder");
    expect(create?.statuses.map((s) => [s.status, s.covered])).toEqual([
      ["201", true],
      ["400", true],
    ]);
    expect(create?.undeclaredStatuses).toEqual([{ status: 503, exchanges: 1 }]);
  });

  it("reads the findings, with the scenarios they name, and the gate as it was written", () => {
    expect(doc.findings).toEqual([
      expect.objectContaining({
        kind: "undocumented",
        method: "GET",
        steps: ["I read the audit trail"],
        scenarios: [
          { name: "Review the audit trail", uri: "features/orders.feature" },
        ],
      }),
      expect.objectContaining({
        kind: "undeclared-status",
        operationId: "createOrder",
        status: 503,
      }),
    ]);
    expect(doc.gate).toEqual({
      thresholds: { operations: 90 },
      failOn: ["undocumented-operation"],
      passed: false,
      failures: [
        "operations 75% < 90%",
        "1 undocumented exchange (undocumented-operation)",
      ],
    });
    expect(doc.skipped).toEqual({ otherSpecs: [], withoutSpec: 0 });
  });
});

describe("readCoverage, on a document with every kind of finding", () => {
  const doc = readCoverage(
    json("api-coverage-rich.coverage.json"),
    "rich.coverage.json"
  );

  it("reads an ambiguous match, a status class, a deprecated operation and what was skipped", () => {
    expect(doc.findings.map((finding) => finding.kind)).toEqual([
      "undocumented",
      "ambiguous",
    ]);
    expect(
      doc.operations
        .find((op) => op.id === "createOrder")
        ?.statuses.map((s) => s.status)
    ).toEqual(["201", "400", "4XX"]);
    expect(
      doc.operations.find((op) => op.id === "cancelOrder")?.deprecated
    ).toBe(true);
    expect(doc.skipped.withoutSpec).toBe(1);
    expect(doc.skipped.otherSpecs).toHaveLength(1);
  });
});

describe("readCoverage, on what it does not read", () => {
  const valid = json("api-coverage.coverage.json");

  it("ignores fields it does not know, and findings of a kind it does not know", () => {
    const later = {
      ...valid,
      somethingNew: { a: 1 },
      findings: [
        ...(valid.findings as unknown[]),
        { kind: "undeclared-header", header: "x-trace" },
      ],
      operations: (valid.operations as Record<string, unknown>[]).map((op) => ({
        ...op,
        parameters: [],
      })),
    };
    const doc = readCoverage(later, "later.json");
    expect(doc.findings).toHaveLength(2);
    expect(doc.operations).toHaveLength(4);
  });

  it(`refuses another version than ${COVERAGE_VERSION}, and says which`, () => {
    expect.assertions(2);
    try {
      readCoverage({ ...valid, version: 2 }, "v2.json");
    } catch (error) {
      expect(error).toBeInstanceOf(CoverageReadError);
      expect(error).toMatchObject({
        reason: "version",
        message: expect.stringContaining("version 2"),
      });
    }
  });

  it("refuses what is not a coverage document, and names the field that is missing", () => {
    for (const bad of [null, [], "text", { hello: 1 }]) {
      expect(() => readCoverage(bad, "x")).toThrowError(
        expect.objectContaining({ reason: "shape" })
      );
    }
    const { measures: _measures, ...withoutMeasures } = valid;
    expect(() => readCoverage(withoutMeasures, "x")).toThrowError(/measures/);
    expect(() =>
      readCoverage({ ...valid, operations: [{ id: "a" }] }, "x")
    ).toThrowError(/operations\[0\]/);
  });
});

describe("readCoverage: the spec's x-tagGroups", () => {
  const valid = json("api-coverage.coverage.json");

  it("reads the groups a document carries, and ignores an entry that names none", () => {
    const doc = readCoverage(
      {
        ...valid,
        tagGroups: [
          { name: "Sales", tags: ["orders", 3, "billing"] },
          { tags: ["orphan"] },
          "nope",
        ],
      },
      "x"
    );
    expect(doc.tagGroups).toEqual([{ name: "Sales", tags: ["orders", "billing"] }]);
  });

  it("has none when the document carries none, or carries something else", () => {
    expect(readCoverage(valid, "x").tagGroups).toBeUndefined();
    expect(readCoverage({ ...valid, tagGroups: "nope" }, "x").tagGroups).toBeUndefined();
    expect(readCoverage({ ...valid, tagGroups: [] }, "x").tagGroups).toBeUndefined();
  });
});
