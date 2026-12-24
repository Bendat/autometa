import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { clearMaskNames, clearSecrets } from "@autometa/env";
import { HTTP_EXCHANGE_MEDIA_TYPE, TRACE_MEDIA_TYPE } from "@autometa/messages";
import { Command } from "commander";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { loadTracesFetch, registerTracesCommand, tracesFetch, waitMs } from "./traces";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TRACE = "0af7651916cd43dd8448eb211c80319c";
const CALL = "b7ad6b7169203331";

/** A backend that has one server span under the call, named with the tenant's key and a token. */
const backend = createServer((request, response) => {
  if (request.headers["authorization"] !== "Bearer read-token") {
    response.writeHead(401).end();
    return;
  }
  response.writeHead(200, { "content-type": "application/json" }).end(
    JSON.stringify({
      result: {
        resourceSpans: [
          {
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: TRACE,
                    spanId: "00f067aa0ba902b7",
                    parentSpanId: CALL,
                    name: "charge tenant-k3y-0001 and till-pa55-0002 by card-n0de-0003",
                    startTimeUnixNano: "1000000",
                    endTimeUnixNano: "2000000",
                    attributes: [{ key: "http.request.header.x-desk", value: { stringValue: "desk-head-0004" } }],
                  },
                ],
              },
            ],
          },
        ],
      },
    })
  );
});

let url = "";
const roots: string[] = [];

beforeAll(async () => {
  await new Promise<void>((resolve) => backend.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(backend.address() as AddressInfo).port}/api/v3/traces/{traceId}`;
});
afterEach(() => {
  clearSecrets();
  clearMaskNames();
  vi.restoreAllMocks();
});
afterAll(() => {
  backend.close();
  roots.forEach((root) => rmSync(root, { recursive: true, force: true }));
});

/** A source of the project's own: two spans and a log line a trace, or nothing, or a failure. */
const OWN_SOURCE = `export default (options) => ({
  name: "own",
  fetch: async (traceId, query) => {
    if (options?.broken) throw new Error("backend down");
    if (options?.empty) return undefined;
    const span = { kind: "server", startMs: 1, durationMs: 1, status: "unset", attributes: {} };
    return {
      spans: [
        { ...span, spanId: "00f067aa0ba902b7", parentSpanId: "${CALL}", name: "take stock" },
        { ...span, spanId: "00f067aa0ba902b8", parentSpanId: "00f067aa0ba902b7", name: "write" },
      ],
      logs: query.logs ? [{ timeMs: 1, severity: "ERROR", message: "stock table locked" }] : [],
    };
  },
});
`;

const project = (config: string, { second = false } = {}): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "traces-command-")));
  roots.push(root);
  for (const name of ["autometa", "config", "env", "suite-tree"]) {
    const link = join(root, "node_modules", "@autometa", name);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(resolve(packageDir, "..", name), link, "junction");
  }
  writeFileSync(join(root, "package.json"), `{"name":"cafe","type":"module"}`);
  writeFileSync(join(root, "autometa.config.ts"), config);
  writeFileSync(join(root, ".env"), "CAFE_TENANT=tenant-k3y-0001\nCAFE_CARD=card-n0de-0003\n");
  mkdirSync(join(root, "steps"));
  writeFileSync(
    join(root, "steps", "suite.ts"),
    `import { defineEnv, defineSuite, e } from "@autometa/autometa";

export const root = defineSuite({ env: defineEnv({ CAFE_CARD: e.string().secret() }) });
`
  );
  mkdirSync(join(root, "traces"));
  writeFileSync(join(root, "traces", "backend.mjs"), OWN_SOURCE);
  mkdirSync(join(root, "reports"));
  const attachment = (mediaType: string, body: unknown) => ({
    attachment: { testCaseStartedId: "a1", body: JSON.stringify(body), contentEncoding: "IDENTITY", mediaType },
  });
  const envelopes = [
    { testRunStarted: { id: "run-1" } },
    attachment(HTTP_EXCHANGE_MEDIA_TYPE, {
      version: 1,
      durationMs: 5,
      trace: { traceId: TRACE, spanIds: [CALL], sampled: true, startMs: 1000 },
    }),
    ...(second
      ? [
          attachment(HTTP_EXCHANGE_MEDIA_TYPE, {
            version: 1,
            durationMs: 5,
            trace: { traceId: "f".repeat(32), spanIds: [CALL], sampled: true, startMs: 1001 },
          }),
        ]
      : []),
    { testStepFinished: { testCaseStartedId: "a1", testStepResult: { status: "FAILED" } } },
    { testRunFinished: { success: false } },
  ];
  writeFileSync(join(root, "reports", "run.ndjson"), `${envelopes.map((each) => JSON.stringify(each)).join("\n")}\n`);
  return root;
};

const configured = (tracing: string): string => `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["steps"] },
    reporting: { redact: ["CAFE_TENANT"] },
    ${tracing}
  },
});
`;

const sourced = (): string =>
  configured(
    `tracing: { propagate: true, source: { otlp: { url: ${JSON.stringify(url)}, headers: { authorization: "Bearer read-token" } } } },`
  );

describe("autometa traces fetch", () => {
  it("fetches from the configured source into reports/run.ndjson, masking what the project declares secret", async () => {
    const root = project(sourced());

    const outcome = await tracesFetch({ cwd: root, wait: "300ms", env: { TILL_PASSWORD: "till-pa55-0002" } });

    expect(outcome).toMatchObject({ exitCode: 0, stdout: ["Traces: 1 found."] });
    const written = readFileSync(join(root, "reports", "run.ndjson"), "utf8");
    expect(written).toContain(TRACE_MEDIA_TYPE);
    expect(written).toContain("charge ‹CAFE_TENANT› and ‹TILL_PASSWORD› by ‹CAFE_CARD›");
    expect(written).not.toContain("tenant-k3y-0001");
    expect(written).not.toContain("card-n0de-0003");
  });

  it("says what a second run has no need to fetch", async () => {
    const root = project(sourced());
    await tracesFetch({ cwd: root, wait: "300ms", env: {} });
    expect((await tracesFetch({ cwd: root, env: {} })).stdout).toEqual(["No traces to fetch, 1 already there."]);
  });

  it("says why there is nothing to fetch", async () => {
    const root = project(sourced());
    const stream = join(root, "reports", "run.ndjson");
    const lines = readFileSync(stream, "utf8").split("\n");

    writeFileSync(stream, lines.filter((line) => !line.includes("http-exchange")).join("\n"));
    expect((await tracesFetch({ cwd: root, env: {} })).stdout[0]).toContain("no recorded request carries one");

    writeFileSync(stream, lines.join("\n").replace('"status":"FAILED"', '"status":"PASSED"'));
    expect((await tracesFetch({ cwd: root, env: {} })).stdout[0]).toContain("no failed scenario recorded a request");
  });

  it("masks the names reporting.mask gives, in the attributes tracing.attributes adds", async () => {
    const root = project(
      configured(
        `reporting: { mask: { headers: ["x-desk"] } },
    tracing: { attributes: ["http.request.header.x-desk"], source: { otlp: { url: ${JSON.stringify(url)}, headers: { authorization: "Bearer read-token" } } } },`
      ).replace('    reporting: { redact: ["CAFE_TENANT"] },\n', "")
    );

    await tracesFetch({ cwd: root, wait: "300ms", env: {} });

    const written = readFileSync(join(root, "reports", "run.ndjson"), "utf8");
    expect(written).toContain("http.request.header.x-desk");
    expect(written).not.toContain("desk-head-0004");
  });

  it.each([
    ["the config asks", "logs: true,", undefined, true],
    ["--logs asks", "", true, true],
    ["neither asks", "", undefined, false],
  ])("keeps log lines when %s", async (_, key, flag, kept) => {
    const root = project(configured(`tracing: { ${key} source: { use: "./traces/backend.mjs" } },`));

    await tracesFetch({ cwd: root, wait: "300ms", env: {}, ...(flag === undefined ? {} : { logs: flag }) });

    expect(readFileSync(join(root, "reports", "run.ndjson"), "utf8").includes("stock table locked")).toBe(kept);
  });

  it("fetches for the attempts --scope asks, up to --max-traces, and says what it left", async () => {
    const root = project(configured(`tracing: { source: { use: "./traces/backend.mjs" } },`), { second: true });
    const stream = join(root, "reports", "run.ndjson");
    writeFileSync(stream, readFileSync(stream, "utf8").replace('"status":"FAILED"', '"status":"PASSED"'));

    const outcome = await tracesFetch({ cwd: root, scope: "all", wait: "300ms", maxTraces: "1", maxSpans: "1", env: {} });

    expect(outcome.stdout).toEqual(["Traces: 1 found.", "1 more trace not fetched (cap 1)."]);
    expect(readFileSync(stream, "utf8")).toContain('\\"omitted\\":{\\"spans\\":1');
  });

  it("waits only as long as --wait says", async () => {
    const root = project(configured(`tracing: { source: { use: "./traces/backend.mjs", options: { empty: true } } },`));
    expect((await tracesFetch({ cwd: root, wait: "1ms", env: {} })).stdout).toEqual(["Traces: 1 not found."]);
  });

  it.each([
    ["500ms", 500],
    ["1.5s", 1500],
    ["2m", 120_000],
  ])("reads --wait %s", (text, expected) => {
    expect(waitMs(text)).toBe(expected);
  });

  it("takes the source of the environment -e names", async () => {
    const root = project(`import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { roots: { features: ["features"], steps: ["steps"] } },
  environments: { lab: { tracing: { source: { use: "./traces/backend.mjs" } } } },
});
`);
    const outcome = await tracesFetch({ cwd: root, environment: "lab", wait: "300ms", env: {} });
    expect(outcome.stdout).toEqual(["Traces: 1 found."]);
  });

  it("passes every flag of the command line on, and exits 1 when every trace failed", async () => {
    const root = project(configured(""), { second: true });
    writeFileSync(
      join(root, "other.config.ts"),
      `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { roots: { features: ["features"], steps: ["steps"] } },
  environments: { lab: { tracing: { source: { use: "./traces/backend.mjs", options: { broken: true } } } } },
});
`
    );
    writeFileSync(join(root, "reports", "other.ndjson"), readFileSync(join(root, "reports", "run.ndjson")));
    vi.spyOn(process, "cwd").mockReturnValue(root);
    const printed: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => void printed.push(line));
    const program = new Command();
    registerTracesCommand(program);
    const before = process.exitCode;
    try {
      await program.parseAsync(
        ["traces", "fetch", "--messages", "reports/other.ndjson", "--scope", "all", "--wait", "1ms"].concat(
          ["--max-traces", "1", "-c", "other.config.ts", "-e", "lab"]
        ),
        { from: "user" }
      );
      expect(process.exitCode).toBe(1);
    } finally {
      process.exitCode = before;
    }

    expect(printed).toEqual(["Traces: 1 error.", "1 more trace not fetched (cap 1)."]);
    expect(readFileSync(join(root, "reports", "other.ndjson"), "utf8")).toContain("backend down");
    expect(readFileSync(join(root, "reports", "run.ndjson"), "utf8")).not.toContain(TRACE_MEDIA_TYPE);
  });

  it("is exit code 2 with no source in the config", async () => {
    const root = project(configured(""));
    await expect(tracesFetch({ cwd: root })).rejects.toMatchObject({ code: "AM4603", exitCode: 2 });
  });

  it.each([
    [{ scope: "some" }, "--scope"],
    [{ wait: "soon" }, "--wait"],
    [{ maxTraces: "0" }, "--max-traces"],
    [{ maxSpans: "many" }, "--max-spans"],
  ])("is exit code 2 for %o", async (options, option) => {
    await expect(tracesFetch({ cwd: "/nowhere", ...options })).rejects.toThrow(option);
    await expect(tracesFetch({ cwd: "/nowhere", ...options })).rejects.toMatchObject({ code: "AM4608", exitCode: 2 });
  });

  it("says how to install the add-on when it is missing", async () => {
    const missing = Object.assign(new Error("Cannot find package '@autometa/traces-fetch' imported from /x"), {
      code: "ERR_MODULE_NOT_FOUND",
    });
    await expect(loadTracesFetch(() => Promise.reject(missing))).rejects.toMatchObject({ code: "AM4604", exitCode: 2 });
    await expect(loadTracesFetch(() => Promise.reject(new Error("broke")))).rejects.toThrow("broke");
  });
});
