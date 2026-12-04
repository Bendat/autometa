import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ExecutorConfig } from "@autometa/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { findRootShifts, rootShiftDiagnostic } from "./root-transition";

describe("AM1006 root transition", () => {
  let base: string;
  let projectRoot: string;
  let cwd: string;

  const config = (extra: Partial<ExecutorConfig> = {}): ExecutorConfig =>
    ({
      runner: "vitest",
      roots: { features: ["features/**/*.feature"], steps: ["steps"], support: ["/abs/support"] },
      ...extra,
    }) as ExecutorConfig;

  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), "autometa-am1006-")));
    projectRoot = join(base, "repo");
    cwd = join(projectRoot, "app");
    mkdirSync(cwd, { recursive: true });
  });

  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  it("reports nothing when cwd is the project root", () => {
    mkdirSync(join(projectRoot, "features"));
    expect(findRootShifts(config(), projectRoot, projectRoot)).toEqual([]);
  });

  it("reports a glob entry by its static folder when that folder exists under cwd", () => {
    mkdirSync(join(cwd, "features"));
    expect(findRootShifts(config(), cwd, projectRoot)).toEqual([
      {
        source: "roots.features",
        entry: "features/**/*.feature",
        before: join(cwd, "features"),
        after: join(projectRoot, "features"),
      },
    ]);
  });

  it("skips absolute entries and entries that do not exist under cwd", () => {
    expect(findRootShifts(config(), cwd, projectRoot)).toEqual([]);
  });

  it("covers events and module group roots", () => {
    mkdirSync(join(cwd, "events"));
    mkdirSync(join(cwd, "modules", "orders"), { recursive: true });
    const shifts = findRootShifts(
      config({
        events: ["events"],
        modules: { groups: { orders: { root: "modules/orders", modules: [] } } },
      } as Partial<ExecutorConfig>),
      cwd,
      projectRoot
    );
    expect(shifts.map((shift) => shift.source)).toEqual([
      "events",
      "modules.groups.orders.root",
    ]);
  });

  it("builds one AM1006 warning naming the entry and both locations", () => {
    mkdirSync(join(cwd, "features"));
    mkdirSync(join(cwd, "steps"));
    const shifts = findRootShifts(config(), cwd, projectRoot);
    const diagnostic = rootShiftDiagnostic(
      shifts,
      cwd,
      projectRoot,
      join(projectRoot, "autometa.config.ts")
    );
    expect(diagnostic?.code).toBe("AM1006");
    expect(diagnostic?.severity).toBe("warning");
    expect(diagnostic?.message).toContain(`it was "${join(cwd, "features")}"`);
    expect(diagnostic?.message).toContain(`is now "${join(projectRoot, "features")}"`);
    expect(diagnostic?.message).toContain("1 other path changed the same way");
  });

  it("builds no warning for no shifts", () => {
    expect(rootShiftDiagnostic([], cwd, projectRoot, "x")).toBeUndefined();
  });
});
