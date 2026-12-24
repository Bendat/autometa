/**
 * The iterations a load keeps in full (design performance-mode PF22, PF23), end to end: a café on a loopback port whose
 * orders sometimes fail in two ways, run as a load in this process and in two workers. Nothing a secret or a masked
 * field holds is in the record or in the report built from it.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { LOAD_SUMMARY_SCHEMA, type LoadExemplar, type LoadSummaryRecord } from "@autometa/messages";
import { validateRecord } from "@autometa/messages/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runPerf } from "./perf";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "perf-exemplars");
/** The report's command, as a project runs it: built by `pnpm build`, which runs before the tests. */
const reportBin = join(packageDir, "..", "report", "dist", "bin.cjs");

const CAFE_URL_VARIABLE = "PERF_TEST_CAFE";
/** A secret by `reporting.redact`, and a header and a body field the client masks by name. Made up, for this test. */
const TILL_CODE_VARIABLE = "CAFE_TILL_CODE";
const TILL_CODE = "till-code-7731-espresso";
const LOYALTY_PIN = "loyalty-pin-4420";
const LOYALTY_CARD = "loyalty-card-9915";

/** The café: every fifth order is refused with a 503, and every order's answer names its loyalty card. */
const startCafe = async (): Promise<{ server: Server; url: string }> => {
  let orders = 0;
  const server = createServer((request, response) => {
    orders += 1;
    const status = orders % 5 === 0 ? 503 : 201;
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify({ id: `order-${orders}`, loyaltyCard: LOYALTY_CARD }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

const suite = `import { defineSuite, httpClient } from "@autometa/autometa";

export const root = defineSuite({
  fixtures() {
    return {
      http: httpClient(
        () => ({
          baseUrl: process.env.PERF_TEST_CAFE as string,
          capture: true,
          mask: { headers: ["x-loyalty-pin"], fields: ["loyaltyCard"] },
        }),
        { scope: "worker" }
      ),
    };
  },
});
const { When, Then } = root;

When("I order a coffee", async ({ http, ensure, log }) => {
  log("opening the till with " + process.env.CAFE_TILL_CODE);
  console.log("console till " + process.env.CAFE_TILL_CODE);
  const order = await http
    .route("orders")
    .header("x-loyalty-pin", "${LOYALTY_PIN}")
    .data({ drink: "espresso", loyaltyCard: "${LOYALTY_CARD}" })
    .post();
  ensure(order.status).toBe(201);
});
let receipts = 0;
Then("I collect the receipt", () => {
  receipts += 1;
  if (receipts % 4 === 0) throw new Error("the receipt printer jammed for " + process.env.CAFE_TILL_CODE);
});
`;

const write = (dir: string, files: Record<string, string>): void => {
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
};

describe("a load's exemplars", () => {
  let cafe: Awaited<ReturnType<typeof startCafe>>;
  let dir = "";
  let counter = 0;

  beforeAll(async () => {
    rmSync(workRoot, { recursive: true, force: true });
    cafe = await startCafe();
  });
  afterAll(async () => {
    await new Promise((resolve) => cafe.server.close(resolve));
    rmSync(workRoot, { recursive: true, force: true });
  });
  beforeEach(() => {
    dir = join(workRoot, `project-${++counter}`);
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    process.env[CAFE_URL_VARIABLE] = cafe.url;
    process.env[TILL_CODE_VARIABLE] = TILL_CODE;
    write(dir, {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features"], steps: ["src/suite.ts"] },
    reporting: { redact: ["${TILL_CODE_VARIABLE}"] },
  },
  environments: {
    load: { perf: { targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 2, iterations: 20 } } },
  },
});
`,
      "src/suite.ts": suite,
      "src/features/cafe.feature": `Feature: The café under load

  @perf
  Scenario: Order a coffee
    When I order a coffee
    Then I collect the receipt
`,
    });
  });
  afterEach(() => {
    delete process.env.AUTOMETA_CACHE_DIR;
    delete process.env[CAFE_URL_VARIABLE];
    delete process.env[TILL_CODE_VARIABLE];
  });

  const secrets = [TILL_CODE, LOYALTY_PIN, LOYALTY_CARD];
  const itemsOf = (exemplar: LoadExemplar) => exemplar.view.attempts.flatMap((attempt) => attempt.items);

  it.each([1, 2])("keeps them in the record and the report, masked, with %i worker(s)", { timeout: 180_000 }, async (workers) => {
    // What reaches the terminal: the capture passes on to the method that was there when it was installed.
    const terminal = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const summary: string[] = [];
    const { exitCode } = await runPerf({
      cwd: dir,
      environment: "load",
      workers,
      formats: ["json:reports/load.json", "messages:reports/load.ndjson"],
      write: (line) => summary.push(line),
      live: () => undefined,
      interrupt: new AbortController().signal,
    });
    // The untimed smoke pass prints as it always did; the load, in this process or a worker's, prints nothing (PF23).
    const printed = terminal.mock.calls.filter(([line]) => String(line).startsWith("console till"));
    terminal.mockRestore();
    expect(printed).toHaveLength(1);
    // The load failed its default error-rate threshold, which is what it is here to do.
    expect(exitCode).toBe(8);
    // The summary names an example of the scenario that failed (PF31), across workers as in one process.
    expect(summary.filter((line) => line.includes("Example:"))).toEqual([
      expect.stringMatching(/^ {4}Example: worker [12], VU 1, [\d.]+ (ms|s|µs) · open it in the report$/u),
    ]);

    const text = readFileSync(join(dir, "reports", "load.json"), "utf8");
    for (const secret of secrets) expect(text).not.toContain(secret);
    const record = JSON.parse(text) as LoadSummaryRecord;
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, record)).toEqual([]);

    const exemplars = record.exemplars ?? [];
    const groups = Object.keys(record.errors);
    expect(groups).toHaveLength(2);
    for (const group of groups) {
      const failures = exemplars.filter((exemplar) => exemplar.errorGroup === group);
      expect(failures.length).toBeGreaterThanOrEqual(1);
      // The first three, and at most the slowest besides.
      expect(failures.length).toBeLessThanOrEqual(6);
      for (const failure of failures) expect(failure.outcome).toBe("failed");
    }
    expect(exemplars.filter((exemplar) => exemplar.kind === "slowest")).toHaveLength(3);
    expect(exemplars.filter((exemplar) => exemplar.kind === "typical").length).toBeLessThanOrEqual(1);
    // From every process that carried the load.
    expect(new Set(exemplars.map((exemplar) => exemplar.worker))).toEqual(new Set(workers === 1 ? [1] : [1, 2]));
    expect(new Set(exemplars.map((exemplar) => exemplar.scenario))).toEqual(new Set(["The café under load › Order a coffee"]));

    const [first] = exemplars;
    // Captured, the step's console output is its log entry, and nothing the load writes (PF23).
    const [order] = itemsOf(first as LoadExemplar);
    expect(order).toMatchObject({ kind: "step", keyword: "When ", text: "I order a coffee" });
    expect(order?.definition?.file).toBe("src/suite.ts");
    expect(order?.logs.map((entry) => `${entry.source} ${entry.text}`)).toEqual([
      "log opening the till with ‹CAFE_TILL_CODE›",
      "console console till ‹CAFE_TILL_CODE›",
    ]);
    const bodies = order?.attachments.map((attachment) => attachment.body ?? "").join("\n") ?? "";
    expect(bodies).toContain("x-loyalty-pin: ‹masked›");
    expect(bodies).toContain('"loyaltyCard":"‹masked›"');

    const html = join(dir, "reports", "load.html");
    execFileSync(process.execPath, [reportBin, join(dir, "reports", "load.ndjson"), "--out", html], {
      // Without the secrets: the page is masked because what it is built from is.
      env: {},
      stdio: "pipe",
    });
    const page = readFileSync(html, "utf8");
    for (const secret of secrets) expect(page).not.toContain(secret);
    expect(page).toContain("opening the till with ‹CAFE_TILL_CODE›");
  });
});
