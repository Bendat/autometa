import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

import { run } from "./support/run-process";

/**
 * Tracing under a real Playwright process: the run's spans are exported as it goes, around the requests each step sent.
 * The loader under test is the built one (`dist`); run `pnpm --filter @autometa/playwright-loader build` after changing it.
 */

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..", "..");
const registerUrl = pathToFileURL(join(packageDir, "dist", "register.js")).href;
const workDir = join(packageDir, ".conformance", "tracing");
const playwrightBin = join(dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json")), "cli.js");

const CUSTOMERS = ["ada", "bo"];

const FILES: Record<string, string> = {
  "package.json": `{ "name": "tracing-project", "private": true, "type": "module" }\n`,
  // Of its own, so that Playwright reads no path aliases of the workspace and loads what a user's project would.
  "tsconfig.json": `{ "compilerOptions": {} }\n`,
  "playwright.config.mjs": `import { defineConfig } from "@playwright/test";
export default defineConfig({ testDir: "./specs", testMatch: "orders.entry.mjs", workers: 1, retries: 0 });
`,
  "specs/orders.entry.mjs": `import "../features/orders.feature";\n`,
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "playwright", roots: { features: ["features"], steps: ["suite.ts"] }, tracing: { export: true } },
});
`,
  "suite.ts": `import { HTTP } from "@autometa/http";
import { defineSuite } from "@autometa/suite-tree";

const cafe = HTTP.create();

export const root = defineSuite({});
root.Given("{word} orders twice", async (name) => {
  await cafe.url(process.env.CAFE_URL).route("orders", name, "first").get();
  await cafe.url(process.env.CAFE_URL).route("orders", name, "second").get();
});
`,
  "features/orders.feature": `Feature: Orders
  Scenario Outline: <customer> orders
    Given <customer> orders twice

    Examples:
      | customer |
${CUSTOMERS.map((customer) => `      | ${customer} |`).join("\n")}
`,
};

interface PostedSpan {
  readonly name: string;
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
}

/** The service under test and the collector at once. */
const cafeServer = async () => {
  const sent: { path: string; traceparent: string }[] = [];
  const exported: PostedSpan[] = [];
  const server = createServer((request, response) => {
    if (request.url === "/v1/traces") {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => (body += chunk));
      request.on("end", () => {
        const posted = JSON.parse(body) as { resourceSpans: { scopeSpans: { spans: PostedSpan[] }[] }[] };
        exported.push(...posted.resourceSpans.flatMap((resource) => resource.scopeSpans.flatMap((scope) => scope.spans)));
        response.end("{}");
      });
      return;
    }
    sent.push({ path: request.url ?? "", traceparent: String(request.headers["traceparent"] ?? "") });
    response.end("{}");
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    sent,
    exported,
    close: () => server.close(),
  };
};

describe("tracing under Playwright", () => {
  it("exports each scenario's spans around the requests it sent", async () => {
    rmSync(workDir, { recursive: true, force: true });
    for (const [rel, content] of Object.entries(FILES)) {
      const target = join(workDir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    // The client is not one of the loader's dependencies: the project brings it, as a user's does.
    mkdirSync(join(workDir, "node_modules", "@autometa"), { recursive: true });
    symlinkSync(resolve(packageDir, "..", "http"), join(workDir, "node_modules", "@autometa", "http"), "junction");

    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) => !/^(VITEST|PLAYWRIGHT_|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS)/u.test(key) && key !== "NODE_ENV"
      )
    );
    const cafe = await cafeServer();
    try {
      const outcome = await run([playwrightBin, "test", "--config", "playwright.config.mjs"], workDir, {
        ...env,
        CAFE_URL: cafe.url,
        OTEL_EXPORTER_OTLP_ENDPOINT: cafe.url,
        AUTOMETA_CACHE_DIR: join(workDir, ".cache"),
        PWTEST_CACHE_DIR: join(workDir, ".pw-cache"),
        NODE_OPTIONS: `--import ${registerUrl}`,
      });
      expect(outcome.code, outcome.output).toBe(0);
    } finally {
      cafe.close();
    }

    for (const customer of CUSTOMERS) {
      const scenario = cafe.exported.find((span) => span.name === `${customer} orders`);
      const step = cafe.exported.find((span) => span.name === `Given ${customer} orders twice`);
      expect(scenario).toBeDefined();
      expect(step?.parentSpanId).toBe(scenario?.spanId);
      const carried = cafe.sent.filter((entry) => entry.path.startsWith(`/orders/${customer}/`)).map((entry) => entry.traceparent.split("-"));
      expect(carried).toHaveLength(2);
      const requests = cafe.exported.filter((span) => span.parentSpanId === step?.spanId);
      expect(requests.map((span) => [span.traceId, span.spanId])).toEqual(carried.map(([, traceId, spanId]) => [traceId, spanId]));
    }
    // Scenario, step and two requests each: the idle cleanup hook is left out.
    expect(cafe.exported).toHaveLength(CUSTOMERS.length * 4);
  }, 120_000);
});
