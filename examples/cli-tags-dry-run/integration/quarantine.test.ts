/**
 * Playbook: the quarantine file, read by a native host.
 *
 * `configs/quarantine` is a project of its own with an `autometa.quarantine.json` next to its config. The file
 * quarantines one scenario by its name and one row of an outline by its cell. `autometa run` hands the Vitest
 * plugin the project it loaded, so the plugin has read, checked and matched the file before any feature runs;
 * the manifest `autometa run` writes records what each entry holds. A run does not hold a quarantined scenario
 * yet (see docs/reference/technical/quarantine.md): the scenarios still run, so this project's steps pass.
 *
 * `configs/quarantine-invalid` has an entry without an owner. The file is refused with AM7001 before any
 * scenario runs, by `autometa run` and by Vitest started directly, which loads the project through the same
 * plugin.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { autometa, vitestRun } from "./support/autometa-cli";

const VALID = "configs/quarantine";
const INVALID = "configs/quarantine-invalid";

interface QuarantineSection {
  readonly file: string;
  readonly entries: readonly {
    readonly index: number;
    readonly state: string;
    readonly entry: { readonly scenario: string; readonly owner: string };
    readonly matches: readonly { readonly uri: string; readonly line: number; readonly rows?: readonly number[] }[];
  }[];
}

describe("the quarantine file", () => {
  it("is read by the Vitest host, which runs the feature: autometa run", async () => {
    const run = await autometa(["run", "--verbose"], { cwd: VALID });

    expect(run.exitCode, run.output).toBe(0);
    // Nothing holds a scenario back yet: the card, voucher, cash and cheque scenarios all ran.
    expect(run.journal).toEqual(["paid: card", "paid: voucher", "paid: cash", "paid: cheque"]);
    expect(run.output).not.toContain("AM7001");

    // The project the host loaded records what each entry holds: where, and for an outline, which rows.
    const path = /Wrote project manifest with definitions: (.+)/u.exec(run.output)?.[1]?.trim();
    expect(path, run.output).toBeDefined();
    const manifest = JSON.parse(readFileSync(path as string, "utf8")) as { quarantine: QuarantineSection };
    expect(manifest.quarantine.file).toBe("autometa.quarantine.json");
    expect(manifest.quarantine.entries.map((held) => [held.index, held.state, held.entry.scenario, held.entry.owner])).toEqual([
      [0, "active", "Pay with a voucher", "payments-team"],
      [1, "active", "Pay with <method>", "ana"],
    ]);
    expect(manifest.quarantine.entries.map((held) => held.matches)).toEqual([
      [{ uri: "features/payments.feature", line: 6 }],
      // The cheque row is the outline's second row (positions are counted from 0).
      [{ uri: "features/payments.feature", line: 9, rows: [1] }],
    ]);
  });

  it("is read by the standalone runtime too: autometa run --standalone", async () => {
    const run = await autometa(["run", "--standalone"], { cwd: VALID });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.journal).toEqual(["paid: card", "paid: voucher", "paid: cash", "paid: cheque"]);
  });

  it("verify finds nothing to fix when every entry names one scenario or row", async () => {
    const run = await autometa(["verify"], { cwd: VALID });

    expect(run.exitCode, run.output).toBe(0);
    expect(run.output).not.toMatch(/AM700\d/u);
  });

  it("refuses an invalid file before any scenario runs, exit 2: autometa run", async () => {
    const run = await autometa(["run"], { cwd: INVALID });

    expect(run.exitCode, run.output).toBe(2);
    expect(run.output).toContain('AM7001 error: autometa.quarantine.json, entries[0]: "owner" is required.');
    expect(run.journal).toEqual([]);
  });

  it("refuses an invalid file when Vitest is started directly: vitest run", async () => {
    const run = await vitestRun([], { cwd: INVALID });

    expect(run.exitCode, run.output).not.toBe(0);
    expect(run.output).toContain('ProjectError: AM7001 error: autometa.quarantine.json, entries[0]: "owner" is required.');
    expect(run.journal).toEqual([]);
  });

  it("verify names the invalid entry, exit 2: autometa verify", async () => {
    const run = await autometa(["verify"], { cwd: INVALID });

    expect(run.exitCode, run.output).toBe(2);
    expect(run.output).toContain('AM7001 error: autometa.quarantine.json, entries[0]: "owner" is required.');
  });
});
