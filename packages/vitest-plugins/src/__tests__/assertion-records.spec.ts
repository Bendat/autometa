import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..", "..");
const sourceEntry = join(packageDir, "src", "index.ts").replace(/\\/gu, "/");
const events = pathToFileURL(join(packageDir, "..", "events", "dist", "index.js")).href;
const workDir = join(packageDir, ".conformance", "assertion-records");
const vitestBin = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");

const FILES: Record<string, string> = {
  "package.json": `{ "name": "records-project", "private": true, "type": "module" }\n`,
  "vitest.config.ts": `import { defineConfig } from "vitest/config";
import { autometa } from ${JSON.stringify(sourceEntry)};

export default defineConfig({
  plugins: [autometa()],
  test: { include: ["**/*.feature"], pool: "forks" },
});
`,
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["suite.ts"] } },
});
`,
  "suite.ts": `import { appendFileSync } from "node:fs";
import { registerTestListener } from ${JSON.stringify(events)};
import { defineSuite } from "@autometa/suite-tree";

registerTestListener({
  onAttachment: ({ event }) => {
    if (event.mediaType === "application/vnd.autometa.assertion+json") {
      const place = event.hook ? "hook" : event.step?.text;
      appendFileSync(process.env.RECORDS_FILE, JSON.stringify([place, JSON.parse(event.body)]) + "\\n");
    }
  },
});

export const root = defineSuite({});
root.Before(({ ensure }) => {
  ensure("open", { label: "till" }).toBe("open");
});
root.Given("an order is placed", ({ ensure }) => {
  ensure(201, { label: "status" }).toBe(201);
});
`,
  "features/orders.feature": `Feature: Orders
  Scenario: An order is placed
    Given an order is placed
`,
};

/** The Vitest host has no Messages stream: the record is on the event, with the step or hook it was made in. */
describe("assertion records under Vitest", () => {
  it("puts each record on the step or hook it ran in", async () => {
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

    const { code, output } = await new Promise<{ code: number; output: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [vitestBin, "run"], {
        cwd: workDir,
        env: { ...env, RECORDS_FILE: records, AUTOMETA_CACHE_DIR: join(workDir, ".cache") },
      });
      let written = "";
      child.stdout.on("data", (chunk: Buffer) => (written += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (written += chunk.toString()));
      child.on("error", reject);
      child.on("close", (status) => resolve({ code: status ?? 1, output: written }));
    });
    expect(code, output).toBe(0);

    const landed = readFileSync(records, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as [string, { label: string; passed: boolean; source: string }]);
    expect(landed.map(([place, record]) => [place, record.label, record.passed])).toEqual([
      ["hook", "till", true],
      ["an order is placed", "status", true],
    ]);
    expect(landed[1]?.[1].source).toMatch(/suite\.ts:\d+$/);
  }, 120_000);
});
