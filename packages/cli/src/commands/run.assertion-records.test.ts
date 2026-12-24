import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { ASSERTION_MEDIA_TYPE, ASSERTION_SCHEMA, type AssertionRecord } from "@autometa/messages";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const workRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".conformance", "run-assertion-records");

interface Envelope {
  readonly testCase?: { readonly testSteps: readonly { readonly id: string; readonly pickleStepId?: string; readonly hookId?: string }[] };
  readonly pickle?: { readonly steps: readonly { readonly id: string; readonly text: string }[] };
  readonly attachment?: { readonly mediaType: string; readonly body: string; readonly testStepId?: string };
}

const FILES: Record<string, string> = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["suite.ts"] } },
});
`,
  "suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Before(({ ensure }) => {
  ensure("open", { label: "till" }).toBe("open");
});
root.Given("an order is placed", ({ ensure }) => {
  ensure(201, { label: "status" }).toBe(201);
});
root.Then("the bill is checked", ({ ensure }) => {
  ensure.soft("9.50", { label: "total" }).toBe("10.00");
  ensure.soft("EUR", { label: "currency" }).toBe("EUR");
});
`,
  "features/orders.feature": `Feature: Orders
  Scenario: An order is billed
    Given an order is placed
    Then the bill is checked
`,
};

/** Where each assertion record of a standalone run landed: a step's text, or `hook`, and the record. */
describe("assertion records in a standalone run", () => {
  let cache: string | undefined;

  beforeAll(() => {
    cache = process.env["AUTOMETA_CACHE_DIR"];
    rmSync(workRoot, { recursive: true, force: true });
    for (const [rel, content] of Object.entries(FILES)) {
      const target = join(workRoot, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    process.env["AUTOMETA_CACHE_DIR"] = join(workRoot, ".cache");
    for (const method of ["log", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation(() => undefined);
    }
  });

  afterAll(() => {
    vi.restoreAllMocks();
    if (cache === undefined) {
      delete process.env["AUTOMETA_CACHE_DIR"];
    } else {
      process.env["AUTOMETA_CACHE_DIR"] = cache;
    }
    rmSync(workRoot, { recursive: true, force: true });
  });

  it("puts each record on the step or hook it ran in", async () => {
    const file = join(workRoot, "reports", "run.ndjson");
    await runFeatures({ cwd: workRoot, mode: "standalone", formats: [`messages:${file}`] });
    const envelopes = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Envelope);
    const texts = new Map(envelopes.flatMap((e) => e.pickle?.steps ?? []).map((step) => [step.id, step.text]));
    const places = new Map(
      envelopes
        .flatMap((e) => e.testCase?.testSteps ?? [])
        .map((step) => [step.id, step.hookId !== undefined ? "hook" : texts.get(step.pickleStepId ?? "")])
    );
    const landed = envelopes.flatMap((e) =>
      e.attachment?.mediaType === ASSERTION_MEDIA_TYPE
        ? [{ place: places.get(e.attachment.testStepId ?? ""), record: JSON.parse(e.attachment.body) as AssertionRecord }]
        : []
    );

    expect(landed.map(({ place, record }) => [place, record.label, record.mode, record.passed])).toEqual([
      ["hook", "till", "hard", true],
      ["an order is placed", "status", "hard", true],
      ["the bill is checked", "total", "soft", false],
      ["the bill is checked", "currency", "soft", true],
    ]);
    expect(landed[1]?.record.source).toMatch(/suite\.ts:\d+$/);
    for (const { record } of landed) {
      expect(Object.keys(ASSERTION_SCHEMA.properties)).toEqual(expect.arrayContaining(Object.keys(record)));
    }
  }, 60_000);
});
