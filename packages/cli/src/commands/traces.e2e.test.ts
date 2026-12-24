import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { HTTP_EXCHANGE_MEDIA_TYPE, TRACE_MEDIA_TYPE, type TraceRecord } from "@autometa/messages";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startStubBackend, type StubBackend } from "../../../tracing/src/__tests__/stub-backend";

/**
 * The whole of pull-back with the built CLI (`dist/bin.cjs`): a run that propagates and exports, against a stub that is
 * both the service under test and the tracing backend, then `autometa traces fetch` on the run's stream.
 */

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cliBin = join(packageDir, "dist", "bin.cjs");

const cleanEnv = (extra: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(VITEST|PLAYWRIGHT_|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS|OTEL_)/u.test(key) && key !== "NODE_ENV" && key !== "NODE_PATH") {
      env[key] = value;
    }
  }
  return { ...env, NO_COLOR: "1", ...extra };
};

let root = "";
let stub: StubBackend;

const cli = (args: string[]): Promise<{ code: number; output: string }> =>
  new Promise((done, reject) => {
    const child = spawn(process.execPath, [cliBin, ...args], {
      cwd: root,
      env: cleanEnv({ CAFE_URL: stub.url }),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => done({ code: code ?? 1, output }));
  });

interface Attached {
  readonly mediaType: string;
  readonly body: string;
  readonly testCaseStartedId?: string;
}

const attachments = (): Attached[] =>
  readFileSync(join(root, "reports", "run.ndjson"), "utf8")
    .trim()
    .split("\n")
    .flatMap((line) => (JSON.parse(line) as { attachment?: Attached }).attachment ?? []);

beforeAll(async () => {
  stub = await startStubBackend();
  root = join(realpathSync(mkdtempSync(join(tmpdir(), "autometa-traces-e2e-"))), "project");
  for (const name of ["autometa", "config", "http", "traces-fetch"]) {
    const link = join(root, "node_modules", "@autometa", name);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(resolve(packageDir, "..", name), link, "junction");
  }
  const files: Record<string, string> = {
    "package.json": `{ "name": "cafe", "private": true, "type": "module" }\n`,
    "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["src/features"], steps: ["src/suite.ts"] },
    tracing: { export: { endpoint: "${stub.url}/v1/traces" }, source: { otlp: { url: "${stub.url}/api/v3/traces/{traceId}" } } },
  },
});
`,
    "src/suite.ts": `import { defineSuite } from "@autometa/autometa";
import { HTTP, ledgerPlugin } from "@autometa/http";

const cafe = HTTP.create({ plugins: [ledgerPlugin()] });

export const root = defineSuite({});
root.When("{word} orders", async (name) => {
  await cafe.url(process.env.CAFE_URL).route("orders", name).param("work", "1").get();
});
root.Then("{word} is served", async (name) => {
  await cafe.url(process.env.CAFE_URL).route("served", name).param("status", name === "bo" ? "500" : "200").get();
  if (name === "bo") {
    throw new Error("not served");
  }
});
`,
    "src/features/ada.feature": "Feature: ada\n  Scenario: ada\n    When ada orders\n    Then ada is served\n",
    "src/features/bo.feature": "Feature: bo\n  Scenario: bo\n    When bo orders\n    Then bo is served\n",
  };
  for (const [rel, content] of Object.entries(files)) {
    const target = join(root, ...rel.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
});

afterAll(async () => {
  await stub.close();
  rmSync(dirname(root), { recursive: true, force: true });
});

describe("a run, then autometa traces fetch", () => {
  it("leaves the failed scenario's server spans in the stream, under the requests that started them", async () => {
    const ran = await cli(["run", "--standalone", "--format", "messages:reports/run.ndjson"]);
    expect(ran.code, ran.output).toBe(1);
    await stub.settled();

    const fetched = await cli(["traces", "fetch", "--wait", "10s"]);
    expect(fetched.output).toContain("Traces: 1 found.");
    expect(fetched.code, fetched.output).toBe(0);

    const written = attachments();
    const [record, ...rest] = written
      .filter((each) => each.mediaType === TRACE_MEDIA_TYPE)
      .map((each) => ({ ...(JSON.parse(each.body) as TraceRecord), attempt: each.testCaseStartedId }));
    expect(rest).toEqual([]);
    const sent = written
      .filter((each) => each.mediaType === HTTP_EXCHANGE_MEDIA_TYPE && each.testCaseStartedId === record?.attempt)
      .map((each) => (JSON.parse(each.body) as { trace: { traceId: string; spanIds: string[] } }).trace);
    expect(sent.map((trace) => trace.traceId)).toEqual([record?.traceId, record?.traceId]);

    // The server's spans only: the run's own, which the backend holds in the same trace, are left out.
    expect(record?.spans.map((span) => [span.service, span.name]).sort()).toEqual([
      ["orders-service", "SELECT orders"],
      ["orders-service", "handle /orders/bo"],
      ["orders-service", "handle /served/bo"],
    ]);
    const under = record?.spans.filter((span) => span.name.startsWith("handle")).map((span) => span.parentSpanId);
    expect(under).toEqual(sent.map((trace) => trace.spanIds[0]));
    expect(record?.spans.find((span) => span.name === "handle /served/bo")?.status).toBe("error");
  });
});
