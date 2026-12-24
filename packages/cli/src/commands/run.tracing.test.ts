import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Trace context from a real `autometa run --standalone`, in one process and with workers: the built CLI (`dist/bin.cjs`;
 * run `pnpm --filter @autometa/cli build` after changing it) against a server that keeps what each request carried.
 */

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cliBin = join(packageDir, "dist", "bin.cjs");
let projectDir = "";

const received: Array<{ path: string; traceparent: string; baggage: string }> = [];

interface PostedSpan {
  readonly name: string;
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
}

/** The spans the run exported. The server is the service under test and the collector at once. */
const exported: PostedSpan[] = [];

const server = createServer((request, response) => {
  if (request.url === "/v1/traces") {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString()));
    request.on("end", () => {
      const posted = JSON.parse(body) as { resourceSpans: { scopeSpans: { spans: PostedSpan[] }[] }[] };
      exported.push(...posted.resourceSpans.flatMap((resource) => resource.scopeSpans.flatMap((scope) => scope.spans)));
      response.end("{}");
    });
    return;
  }
  received.push({
    path: request.url ?? "",
    traceparent: String(request.headers["traceparent"] ?? ""),
    baggage: String(request.headers["baggage"] ?? ""),
  });
  response.end("{}");
});

const cleanEnv = (extra: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(VITEST|PLAYWRIGHT_|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS)/u.test(key) && key !== "NODE_ENV" && key !== "NODE_PATH") {
      env[key] = value;
    }
  }
  return { ...env, NO_COLOR: "1", ...extra };
};

const run = (args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number; output: string }> =>
  new Promise((done, reject) => {
    const child = spawn(process.execPath, [cliBin, "run", "--standalone", ...args], {
      cwd: projectDir,
      env: cleanEnv(env),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => done({ code: code ?? 1, output: stripVTControlCharacters(output) }));
  });

const feature = (name: string): string => `Feature: ${name}
  Scenario: ${name}
    Given ${name} orders twice
`;

describe("autometa run --standalone with tracing", () => {
  let url = "";

  beforeAll(async () => {
    projectDir = join(realpathSync(mkdtempSync(join(tmpdir(), "autometa-run-tracing-"))), "project");
    for (const name of ["autometa", "config", "http"]) {
      const link = join(projectDir, "node_modules", "@autometa", name);
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(resolve(packageDir, "..", name), link, "junction");
    }
    const files: Record<string, string> = {
      "package.json": `{ "name": "tracing-project", "private": true, "type": "module" }\n`,
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
  environments: {
    traced: { tracing: { propagate: true, baggage: true, sample: 0 } },
    exported: { tracing: { export: true } },
  },
});
`,
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";
import { HTTP } from "@autometa/http";

const cafe = HTTP.create();

export const root = defineSuite({});
root.Before(({ cleanup, scenario }) => {
  if (process.env.CAFE_TIDY && scenario.name === "bo") {
    cleanup.add("delete the order", async () => {
      await cafe.url(process.env.CAFE_URL).route("tidied", "bo").delete();
    });
  }
});
root.Given("{word} orders twice", async (name) => {
  await cafe.url(process.env.CAFE_URL).route("orders", name, "first").get();
  await cafe.url(process.env.CAFE_URL).route("orders", name, "second").get();
});
`,
      "src/features/ada.feature": feature("ada"),
      "src/features/bo.feature": feature("bo"),
    };
    for (const [rel, content] of Object.entries(files)) {
      const target = join(projectDir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterAll(() => {
    server.close();
    rmSync(dirname(projectDir), { recursive: true, force: true });
  });

  it("adds no header in an environment that does not ask for it", async () => {
    received.length = 0;
    const result = await run([], { CAFE_URL: url });
    expect(result.code, result.output).toBe(0);
    expect(received).toHaveLength(4);
    expect(received.map(({ traceparent, baggage }) => traceparent + baggage)).toEqual(["", "", "", ""]);
  }, 120_000);

  it.each(["1", "2"])("sends a trace for each scenario, naming one run, with --workers %s", async (workers) => {
    received.length = 0;
    const result = await run(["-e", "traced", "--workers", workers], { CAFE_URL: url });
    expect(result.code, result.output).toBe(0);
    expect(received).toHaveLength(4);
    const traceIdOf = (path: string): string => received.find((entry) => entry.path === path)?.traceparent.split("-")[1] ?? "";
    for (const name of ["ada", "bo"]) {
      expect(traceIdOf(`/orders/${name}/first`)).toMatch(/^[0-9a-f]{32}$/u);
      expect(traceIdOf(`/orders/${name}/second`)).toBe(traceIdOf(`/orders/${name}/first`));
    }
    expect(traceIdOf("/orders/ada/first")).not.toBe(traceIdOf("/orders/bo/first"));
    // `sample: 0` marks every trace unsampled.
    expect(received.every((entry) => entry.traceparent.endsWith("-00"))).toBe(true);
    const runs = received.map((entry) => /autometa\.run=([0-9a-z]+)/u.exec(entry.baggage)?.[1]);
    expect(new Set(runs).size).toBe(1);
    expect(runs[0]).toBeDefined();
  }, 120_000);

  it.each(["1", "2"])("exports each scenario's spans around the requests it sent, with --workers %s", async (workers) => {
    received.length = 0;
    exported.length = 0;
    const result = await run(["-e", "exported", "--workers", workers], { CAFE_URL: url, CAFE_TIDY: "1", OTEL_EXPORTER_OTLP_ENDPOINT: url });
    expect(result.code, result.output).toBe(0);
    for (const name of ["ada", "bo"]) {
      const scenario = exported.find((span) => span.name === name);
      const step = exported.find((span) => span.name === `Given ${name} orders twice`);
      expect(scenario).toBeDefined();
      expect(step?.parentSpanId).toBe(scenario?.spanId);
      const sent = received.filter((entry) => entry.path.startsWith(`/orders/${name}/`)).map((entry) => entry.traceparent.split("-"));
      const requests = exported.filter((span) => span.parentSpanId === step?.spanId);
      // The server's own spans would hang from these ids: they are the ones it was sent.
      expect(requests.map((span) => [span.traceId, span.spanId])).toEqual(sent.map(([, traceId, spanId]) => [traceId, spanId]));
      expect(sent.every(([, traceId]) => traceId === scenario?.traceId)).toBe(true);
      // Autometa's own hook, which runs a scenario's cleanups, shows only where a cleanup sent something.
      expect(exported.filter((span) => span.parentSpanId === scenario?.spanId).map((span) => span.name).sort()).toEqual(
        name === "bo" ? [`Given ${name} orders twice`, "afterScenario", "beforeScenario"] : [`Given ${name} orders twice`, "beforeScenario"]
      );
      const cleanup = exported.find((span) => span.name === "afterScenario" && span.parentSpanId === scenario?.spanId);
      expect(exported.filter((span) => span.parentSpanId === cleanup?.spanId && cleanup !== undefined)).toHaveLength(name === "bo" ? 1 : 0);
    }
    expect(exported).toHaveLength(12);
  }, 120_000);
});
