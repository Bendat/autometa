import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..", "..");
const sourceEntry = join(packageDir, "src", "index.ts").replace(/\\/gu, "/");
const events = pathToFileURL(join(packageDir, "..", "events", "dist", "index.js")).href;
const workDir = join(packageDir, ".conformance", "tracing");
const vitestBin = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");

const CUSTOMERS = ["ada", "bo", "cy", "di"];
/** The trace context a suite's own instrumentation adds to every request, as OpenTelemetry's undici one does. */
const OWN_TRACE_ID = "a".repeat(32);

const FILES: Record<string, string> = {
  "package.json": `{ "name": "tracing-project", "private": true, "type": "module" }\n`,
  "vitest.config.ts": `import { defineConfig } from "vitest/config";
import { autometa } from ${JSON.stringify(sourceEntry)};

export default defineConfig({
  plugins: [autometa()],
  test: { include: ["**/*.feature"], pool: "forks" },
});
`,
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["suite.ts"] },
    tracing: { propagate: true, baggage: true, export: true },
  },
});
`,
  "suite.ts": `import { appendFileSync } from "node:fs";
import { subscribe } from "node:diagnostics_channel";
import { registerTestListener } from ${JSON.stringify(events)};
import { HTTP, ledgerPlugin } from "@autometa/http";
import { defineSuite } from "@autometa/suite-tree";

subscribe("undici:request:create", (message) => {
  (message as { request: { addHeader(name: string, value: string): void } }).request.addHeader(
    "traceparent",
    "00-${OWN_TRACE_ID}-${"b".repeat(16)}-01"
  );
});

registerTestListener({
  onAttachment: ({ event }) => {
    if (event.mediaType === "application/vnd.autometa.http-exchange+json") {
      appendFileSync(process.env.RECORDS_FILE, event.body + "\\n");
    }
  },
});

const cafe = HTTP.create({ plugins: [ledgerPlugin()] });

export const root = defineSuite({});
root.Given("{word} orders twice", async (name) => {
  await cafe.url(process.env.CAFE_URL).route("orders", name, "first").get();
  await cafe.url(process.env.CAFE_URL).route("orders", name, "second").get();
});
`,
  "features/orders.feature": `@concurrent
Feature: Orders
  Scenario Outline: <customer> orders
    Given <customer> orders twice

    Examples:
      | customer |
${CUSTOMERS.map((customer) => `      | ${customer} |`).join("\n")}
`,
};

interface Received {
  readonly path: string;
  readonly traceparents: readonly string[];
  readonly baggage: string;
}

interface PostedSpan {
  readonly name: string;
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
}

/**
 * A server that answers each scenario's first request only once every scenario has sent one, so a run whose scenarios do
 * not overlap is told apart from one whose scenarios do.
 */
const cafeServer = async () => {
  const received: Received[] = [];
  const exported: PostedSpan[] = [];
  const waiting: ServerResponse[] = [];
  let overlapped = false;
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const values = (header: string) =>
      request.rawHeaders.filter((_, index) => index % 2 === 1 && request.rawHeaders[index - 1]?.toLowerCase() === header);
    const path = request.url ?? "";
    // The same server is the collector the run exports to.
    if (path === "/v1/traces") {
      let body = "";
      request.on("data", (chunk: Buffer) => (body += chunk.toString()));
      request.on("end", () => {
        const posted = JSON.parse(body) as { resourceSpans: { scopeSpans: { spans: PostedSpan[] }[] }[] };
        exported.push(...posted.resourceSpans.flatMap((resource) => resource.scopeSpans.flatMap((scope) => scope.spans)));
        response.end("{}");
      });
      return;
    }
    received.push({ path, traceparents: values("traceparent"), baggage: values("baggage").join(",") });
    if (!path.endsWith("/first")) {
      response.end("{}");
      return;
    }
    waiting.push(response);
    if (waiting.length === CUSTOMERS.length) {
      overlapped = true;
      waiting.forEach((held) => held.end("{}"));
    } else {
      setTimeout(() => response.writableEnded || response.end("{}"), 10_000);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${address.port}`,
    received,
    exported,
    overlapped: () => overlapped,
    close: () => server.close(),
  };
};

describe("trace context under Vitest", () => {
  it("gives each concurrent scenario its own trace and spans, over the traceparent the suite's instrumentation adds", async () => {
    rmSync(workDir, { recursive: true, force: true });
    for (const [rel, content] of Object.entries(FILES)) {
      const target = join(workDir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    const records = join(workDir, "records.ndjson");
    writeFileSync(records, "");
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !/^(VITEST|AUTOMETA_|CUCUMBER_FILTER_TAGS)/u.test(key) && key !== "NODE_ENV")
    );
    const cafe = await cafeServer();

    try {
      const { code, output } = await new Promise<{ code: number; output: string }>((resolve, reject) => {
        const child = spawn(process.execPath, [vitestBin, "run"], {
          cwd: workDir,
          env: {
            ...env,
            CAFE_URL: cafe.url,
            OTEL_EXPORTER_OTLP_ENDPOINT: cafe.url,
            RECORDS_FILE: records,
            AUTOMETA_CACHE_DIR: join(workDir, ".cache"),
          },
        });
        let written = "";
        child.stdout.on("data", (chunk: Buffer) => (written += chunk.toString()));
        child.stderr.on("data", (chunk: Buffer) => (written += chunk.toString()));
        child.on("error", reject);
        child.on("close", (status) => resolve({ code: status ?? 1, output: written }));
      });
      expect(code, output).toBe(0);
    } finally {
      cafe.close();
    }

    expect(cafe.overlapped()).toBe(true);
    expect(cafe.received).toHaveLength(CUSTOMERS.length * 2);
    // One traceparent on each request, and never the instrumentation's.
    for (const request of cafe.received) {
      expect(request.traceparents).toHaveLength(1);
      expect(request.traceparents[0]).not.toContain(OWN_TRACE_ID);
    }

    const landed = readFileSync(records, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { step: { text: string }; trace: { traceId: string; spanIds: string[] } });
    const traceIds = CUSTOMERS.map((customer) => {
      const sent = ["first", "second"].map((which) => {
        const request = cafe.received.find((entry) => entry.path === `/orders/${customer}/${which}`);
        const [, traceId, spanId] = (request?.traceparents[0] ?? "").split("-");
        expect(request?.baggage).toContain(`autometa.scenario=${encodeURIComponent(`features/orders.feature#${customer} orders`)}`);
        return { traceId, spanId };
      });
      expect(sent[0]?.traceId).toBe(sent[1]?.traceId);
      expect(sent[0]?.spanId).not.toBe(sent[1]?.spanId);
      // The scenario's records name the ids its requests carried.
      const own = landed.filter((record) => record.step.text === `${customer} orders twice`);
      expect(own.map((record) => [record.trace.traceId, ...record.trace.spanIds])).toEqual(
        sent.map(({ traceId, spanId }) => [traceId, spanId])
      );
      // The exported spans nest: scenario, step, then a span with each id the server was sent.
      const scenario = cafe.exported.find((span) => span.name === `${customer} orders`);
      const step = cafe.exported.find((span) => span.name === `Given ${customer} orders twice`);
      expect(scenario?.traceId).toBe(sent[0]?.traceId);
      expect(step?.parentSpanId).toBe(scenario?.spanId);
      expect(cafe.exported.filter((span) => span.parentSpanId === step?.spanId).map((span) => span.spanId)).toEqual(
        sent.map(({ spanId }) => spanId)
      );
      return sent[0]?.traceId;
    });
    expect(new Set(traceIds).size).toBe(CUSTOMERS.length);
    expect(new Set(cafe.received.map((request) => /autometa\.run=([^,;]+)/u.exec(request.baggage)?.[1])).size).toBe(1);
  }, 120_000);
});
