import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const project = join(dirname(fileURLToPath(import.meta.url)), "..");
const bin = join(project, "node_modules", "@autometa", "autometa", "dist", "bin.cjs");
const reportBin = join(project, "node_modules", "@autometa", "report", "dist", "bin.cjs");

/** This run's Vitest and Autometa state is not the nested run's. */
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:VITEST|AUTOMETA_|CAFE_|LOYALTY_|NODE_OPTIONS)/u.test(name)));

const node = (args: readonly string[]) => spawnSync(process.execPath, [...args], { cwd: project, env, encoding: "utf8" });

// The load of `load/`, as the docs site runs it for its sample report. It takes about half a minute.
describe("the café's load", () => {
  it("finishes, meets its thresholds and builds into a report", () => {
    const work = mkdtempSync(join(tmpdir(), "cafe-load-"));
    try {
      const stream = join(work, "load.ndjson");
      const record = join(work, "load.json");
      const ran = node([bin, "perf", "-c", "load/autometa.config.ts", "-e", "load", "--format", `messages:${stream}`, "--format", `json:${record}`]);
      expect(ran.status, `${ran.stdout}${ran.stderr}`).toBe(0);

      const summary = JSON.parse(readFileSync(record, "utf8")) as {
        groups: { name: string; iterations: number }[];
        periods: { name: string }[];
      };
      expect(summary.groups.map((group) => group.name)).toEqual(["menu", "orders"]);
      expect(summary.groups.every((group) => group.iterations > 0)).toBe(true);
      expect(summary.periods.map((period) => period.name)).toEqual(["menu alone", "order rush"]);
      expect(readFileSync(stream, "utf8")).toContain('"testRunFinished"');

      const html = join(work, "load.html");
      const built = node([reportBin, stream, "--out", html]);
      expect(built.status, `${built.stdout}${built.stderr}`).toBe(0);
      expect(statSync(html).size).toBeGreaterThan(0);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
