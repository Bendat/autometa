import { describe, expect, it } from "vitest";

import {
  conformanceProjects,
  judgeRun,
  renderParityTable,
  type ConformanceProject,
  type HostRun,
  type ParityCell,
} from "@autometa/project/testing";

import { driveProject, MODES, sorted, type Mode } from "./differential-harness";

/**
 * The parity block of the differential, for one shard of the conformance projects: project `n` belongs to shard
 * `n % shards`. A shard drives its own projects through every mode and judges them, so the shards are spec files that
 * Vitest runs side by side.
 */
export const defineParity = (shard: number, shards: number): void => {
  const projects = conformanceProjects.filter((_, at) => at % shards === shard);

  describe(`playwright differential: the manifest modes agree with the run that has none (shard ${shard + 1} of ${shards})`, () => {
    const runs = new Map<string, HostRun & { output: string }>();
    const key = (project: ConformanceProject, mode: Mode): string => `${project.name}|${mode}`;

    it(
      "drives every conformance project of the shard through every mode",
      async () => {
        // A few at a time: each run is a Playwright process.
        const queue = projects.flatMap((project) => MODES.map((mode) => ({ project, mode })));
        const workers = Array.from({ length: 4 }, async () => {
          for (let item = queue.shift(); item; item = queue.shift()) {
            runs.set(key(item.project, item.mode), await driveProject(item.project, item.mode));
          }
        });
        await Promise.all(workers);
        expect(runs.size).toBe(projects.length * MODES.length);
      },
      1_500_000
    );

    for (const project of projects) {
      describe(project.name, () => {
        for (const mode of MODES) {
          it(`${mode} meets the project's expectations (or is a known failure)`, () => {
            const hostRun = runs.get(key(project, mode));
            expect(hostRun, "the run exists").toBeDefined();
            if (!hostRun) return;
            const cell = judgeRun(project, "playwright", mode, hostRun);
            expect(
              cell.outcome === "pass" || cell.outcome === "known",
              `${cell.outcome}: ${(cell.detail ?? []).join("; ")}\n${hostRun.output}`
            ).toBe(true);
          });
        }

        for (const mode of MODES.filter((candidate) => candidate !== "no-manifest")) {
          const reference = "no-manifest";
          it(`${mode} reports exactly what ${reference} reports`, () => {
            const wanted = runs.get(key(project, reference));
            const other = runs.get(key(project, mode));
            expect(wanted).toBeDefined();
            expect(other).toBeDefined();
            if (!wanted || !other) return;
            expect(sorted(other)).toEqual(sorted(wanted));
          });
        }
      });
    }

    it("prints the parity table", () => {
      const cells: ParityCell[] = [];
      for (const project of projects) {
        for (const mode of MODES) {
          const hostRun = runs.get(key(project, mode));
          if (hostRun) cells.push(judgeRun(project, "playwright", mode, hostRun));
        }
      }
      const table = renderParityTable(cells);
      console.log(`\n${table}\n`);
      expect(cells.length).toBe(projects.length * MODES.length);
    });
  });
};
