import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AM4411, AM4418, AM4419, isSpecError, loadSpec } from "../index";
import { GATE_EXIT_CODE, HTTP_EXCHANGE_MEDIA_TYPE, parseGate, readExchanges, runCoverageOpenapi } from "../runner";

import { useTempFiles } from "./helpers";

const tempFiles = useTempFiles();

const CAFE = `openapi: 3.0.3
info: { title: Cafe, version: '1' }
paths:
  /orders:
    get:
      operationId: listOrders
      responses:
        '200': { description: ok }
        '401': { description: no }
  /orders/{orderId}:
    parameters: [{ name: orderId, in: path, required: true, schema: { type: string } }]
    get:
      operationId: getOrder
      responses:
        '200': { description: ok }
  /health:
    get:
      operationId: getHealth
      responses:
        '200': { description: ok }
`;

type Line = Record<string, unknown>;

/** One scenario's worth of a Cucumber Messages stream: a pickle, a test case, a start and attachments. */
const scenario = (id: string, name: string, exchanges: Record<string, unknown>[], uri = "features/orders.feature"): Line[] => [
  { pickle: { id: `p-${id}`, name, uri, steps: [] } },
  { testCase: { id: `tc-${id}`, pickleId: `p-${id}`, testSteps: [] } },
  { testCaseStarted: { id: `tcs-${id}`, testCaseId: `tc-${id}`, attempt: 0 } },
  ...exchanges.map((record, index) => ({
    attachment: {
      mediaType: HTTP_EXCHANGE_MEDIA_TYPE,
      contentEncoding: "IDENTITY",
      body: JSON.stringify({ version: 1, durationMs: 1, attempts: 1, params: { query: [], header: [] }, ...record }),
      testStepId: `ts-${id}-${index}`,
      testCaseStartedId: `tcs-${id}`,
    },
  })),
];

const ndjson = (lines: Line[]): string => `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;

/** The project folder with the spec, and a way to write the records of calls made against it. */
const project = async () => {
  const dir = tempFiles({ "specs/cafe.yaml": CAFE });
  const spec = await loadSpec("specs/cafe.yaml", { cwd: dir, name: "cafe" });
  const hit = (operationId: string, status: number, extra: Record<string, unknown> = {}) => ({
    method: "GET",
    spec: "cafe",
    specHash: spec.hash,
    operationId,
    match: "matched",
    status,
    ...extra,
  });
  return { dir, spec, hit };
};

const failureOf = async (run: () => Promise<unknown>) => {
  const error = await run().catch((caught: unknown) => caught);
  expect(isSpecError(error)).toBe(true);
  return error as Error & { diagnostics: { code: string }[]; exitCode: number };
};

describe("readExchanges", () => {
  it("reads the exchange records of a stream with the scenario each was made in", async () => {
    const { hit } = await project();
    const dir = tempFiles({ "run.ndjson": ndjson(scenario("1", "Health check", [hit("getHealth", 200)])) });

    const observations = await readExchanges(join(dir, "run.ndjson"), "run.ndjson");

    expect(observations).toHaveLength(1);
    expect(observations[0]?.scenario).toEqual({ name: "Health check", uri: "features/orders.feature" });
    expect(observations[0]?.exchange).toMatchObject({ operationId: "getHealth", status: 200 });
  });

  it("reads a base64 body, and ignores attachments of other media types", async () => {
    const lines = scenario("1", "Health check", []);
    lines.push(
      {
        attachment: {
          mediaType: HTTP_EXCHANGE_MEDIA_TYPE,
          contentEncoding: "BASE64",
          body: Buffer.from(JSON.stringify({ version: 1, method: "GET", status: 200 })).toString("base64"),
          testCaseStartedId: "tcs-1",
        },
      },
      { attachment: { mediaType: "text/plain", body: "hello", testCaseStartedId: "tcs-1" } }
    );
    const dir = tempFiles({ "run.ndjson": ndjson(lines) });

    const observations = await readExchanges(join(dir, "run.ndjson"));

    expect(observations.map((entry) => entry.exchange.method)).toEqual(["GET"]);
    expect(observations[0]?.scenario?.name).toBe("Health check");
  });

  it.each([
    ["a file that is not there", undefined, "Cannot read"],
    ["an empty file", "", "is empty"],
    ["a line that is not JSON", '{"pickle":{"id":"p"}}\nthis is not json\n', "run.ndjson:2 is not JSON"],
    ["a line that is not an envelope", "[1,2]\n", "run.ndjson:1 is not a Cucumber Messages envelope"],
    ["another JSON report", '{"someOtherReport":true}\n', "run.ndjson:1 is not a Cucumber Messages envelope"],
    ["an empty object", "{}\n", "run.ndjson:1 is not a Cucumber Messages envelope"],
  ])("refuses %s with AM4418, so half a stream never looks complete", async (_name, content, message) => {
    const dir = tempFiles(content === undefined ? {} : { "run.ndjson": content });

    const error = await failureOf(() => readExchanges(join(dir, "run.ndjson"), "run.ndjson"));

    expect(error.diagnostics[0]?.code).toBe(AM4418);
    expect(error.message).toContain(message);
  });
});

describe("a very large stream", () => {
  it("is read and merged without passing every exchange as a function argument", async () => {
    const { dir, hit } = await project();
    const count = 150_000;
    const lines = scenario("1", "Everything at once", []);
    // The smallest record that names an operation, so the test spends its time on the count and not on the parsing.
    const body = JSON.stringify({ method: "GET", specHash: hit("x", 1).specHash, operationId: "listOrders", match: "matched", status: 200 });
    const exchange = JSON.stringify({ attachment: { mediaType: HTTP_EXCHANGE_MEDIA_TYPE, body, testCaseStartedId: "tcs-1" } });
    const files = tempFiles({
      "run.ndjson": `${lines.map((line) => JSON.stringify(line)).join("\n")}\n${Array.from({ length: count }, () => exchange).join("\n")}\n`,
    });

    const result = await runCoverageOpenapi({ root: dir, cwd: files, specs: { cafe: { source: "specs/cafe.yaml" } }, messages: ["run.ndjson"] });

    expect(result.results[0]?.report.inputs.exchanges).toBe(count);
    expect(result.results[0]?.report.operations[0]).toMatchObject({ id: "listOrders", exchanges: count, scenarios: 1 });
  }, 120_000);
});

describe("runCoverageOpenapi", () => {
  it("merges several streams, writes coverage.json and Markdown, and says where", async () => {
    const { dir, spec, hit } = await project();
    const shardA = ndjson([
      ...scenario("1", "Browse the orders", [hit("listOrders", 200)]),
      ...scenario("2", "Check the kitchen", [hit("getHealth", 200)]),
    ]);
    const shardB = ndjson([
      ...scenario("1", "Read one order", [hit("getOrder", 200)]),
      ...scenario("2", "Sneak in a call", [{ method: "POST", spec: "cafe", specHash: spec.hash, match: "undocumented", status: 404 }]),
    ]);
    const files = tempFiles({ "shards/a/run.ndjson": shardA, "shards/b/run.ndjson": shardB });

    // The spec lives in `dir` (the project root) and the streams in `files` (the folder the command runs in).
    const result = await runCoverageOpenapi({
      root: dir,
      cwd: files,
      specs: { cafe: { source: "specs/cafe.yaml" } },
      messages: ["shards/a/run.ndjson", "shards/b/run.ndjson"],
      out: "reports",
    });

    expect(result.exitCode).toBe(0);
    const [cafe] = result.results;
    expect(cafe?.jsonPath).toBe("reports/cafe.coverage.json");
    expect(cafe?.markdownPath).toBe("reports/cafe.coverage.md");
    const written = JSON.parse(readFileSync(join(files, "reports", "cafe.coverage.json"), "utf8")) as Record<string, unknown>;
    expect(written).toEqual(JSON.parse(JSON.stringify(cafe?.report)));
    expect(written).toMatchObject({
      version: 1,
      spec: { name: "cafe", title: "Cafe" },
      inputs: { sources: 2, exchanges: 4, scenarios: 4 },
      measures: { operations: { covered: 3, total: 3, percent: 100 }, statuses: { covered: 3, total: 4, percent: 75 } },
    });
    expect(written.findings).toEqual([expect.objectContaining({ kind: "undocumented", method: "POST", exchanges: 1 })]);
    expect(readFileSync(join(files, "reports", "cafe.coverage.md"), "utf8")).toContain("## API coverage: cafe");
    expect(result.lines).toEqual([
      "cafe: operations 3/3 (100%), statuses 3/4 (75%), 1 finding",
      "  reports/cafe.coverage.json",
      "  reports/cafe.coverage.md",
    ]);
  });

  it("counts a QUERY call against an OpenAPI 3.2 query operation (D-156)", async () => {
    const dir = tempFiles({
      "specs/cafe.yaml": [
        "openapi: 3.2.0",
        "info: { title: Cafe, version: '2' }",
        "paths:",
        "  /orders/search:",
        "    query:",
        "      operationId: searchOrders",
        "      responses:",
        "        '200': { description: ok }",
        "  /orders:",
        "    get:",
        "      operationId: listOrders",
        "      responses:",
        "        '200': { description: ok }",
        "",
      ].join("\n"),
    });
    const spec = await loadSpec("specs/cafe.yaml", { cwd: dir, name: "cafe" });
    const stream = ndjson(
      scenario("1", "Search the open orders", [
        { method: "QUERY", spec: "cafe", specHash: spec.hash, operationId: "searchOrders", match: "matched", status: 200 },
      ])
    );
    const files = tempFiles({ "run.ndjson": stream });

    const result = await runCoverageOpenapi({
      root: dir,
      cwd: files,
      specs: { cafe: { source: "specs/cafe.yaml" } },
      messages: ["run.ndjson"],
      out: "reports",
    });

    expect(result.lines[0]).toBe("cafe: operations 1/2 (50%), statuses 1/2 (50%), 0 findings");
    const markdown = readFileSync(join(files, "reports", "cafe.coverage.md"), "utf8");
    expect(markdown).toContain("`QUERY /orders/search`");
  });

  it("exits 8 when a threshold or failOn fails, and still writes the report", async () => {
    const { dir, hit } = await project();
    const files = tempFiles({ "run.ndjson": ndjson(scenario("1", "Browse", [hit("listOrders", 200)])) });

    const result = await runCoverageOpenapi({
      root: dir,
      cwd: files,
      specs: { cafe: { source: "specs/cafe.yaml" } },
      messages: ["run.ndjson"],
      thresholds: ["operations=80"],
    });

    expect(result.exitCode).toBe(GATE_EXIT_CODE);
    expect(result.exitCode).toBe(8);
    expect(result.lines.at(-1)).toBe("  gate failed: operations 33.3% < 80%");
    expect(existsSync(join(files, "reports", "cafe.coverage.json"))).toBe(true);
    expect(readFileSync(join(files, "reports", "cafe.coverage.md"), "utf8")).toContain("**Gate failed:** operations 33.3% < 80%. Exit code 8.");
  });

  it("counts nothing from a stream recorded against another version of the spec", async () => {
    const { dir } = await project();
    const files = tempFiles({
      "run.ndjson": ndjson(
        scenario("1", "Old run", [{ method: "GET", spec: "cafe", specHash: "sha256:stale", operationId: "listOrders", match: "matched", status: 200 }])
      ),
    });

    const result = await runCoverageOpenapi({ root: dir, cwd: files, specs: { cafe: { source: "specs/cafe.yaml" } }, messages: ["run.ndjson"] });

    expect(result.results[0]?.report.measures.operations.covered).toBe(0);
    expect(result.results[0]?.report.skipped.otherSpecs).toEqual([{ spec: "cafe", specHash: "sha256:stale", exchanges: 1 }]);
  });

  it.each([
    ["an unknown spec name", { only: ["bar"] }, AM4411],
    ["no run stream", { messages: [] }, AM4418],
    ["a threshold that is not a percent", { thresholds: ["operations=lots"] }, AM4419],
  ])("refuses %s", async (_name, extra, code) => {
    const { dir } = await project();

    const error = await failureOf(() =>
      runCoverageOpenapi({ root: dir, cwd: dir, specs: { cafe: { source: "specs/cafe.yaml" } }, messages: ["run.ndjson"], ...extra })
    );

    expect(error.diagnostics[0]?.code).toBe(code);
    expect(error.exitCode).toBe(2);
  });
});

describe("parseGate", () => {
  it("reads thresholds and failOn, and is undefined when there are none", () => {
    expect(parseGate(["operations=80", "statuses=50.5"], ["undocumented-operation"])).toEqual({
      thresholds: { operations: 80, statuses: 50.5 },
      failOn: ["undocumented-operation"],
    });
    expect(parseGate([], [])).toBeUndefined();
  });

  it.each([["operations"], ["operations="], ["parameters=50"], ["operations=101"], ["operations=-1"]])("refuses the threshold %s", (entry) => {
    expect(() => parseGate([entry])).toThrow(/AM4419/);
  });

  it("refuses a failOn name it does not know", () => {
    expect(() => parseGate([], ["deprecated-used"])).toThrow(/AM4419.*undocumented-operation/);
  });
});
