import { describe, expect, it } from "vitest";

import { resolveProject, type ProjectModel } from "../pure";
import { checkModel, checkRun, judgeRun, renderParityTable, summarizeModel } from "../testing";
import type { ConformanceProject, HostRun } from "../testing";

const model: ProjectModel = resolveProject({
  root: "/repo",
  config: { roots: { features: ["features"] }, modules: { stepScoping: "scoped", groups: { api: { root: "groups/api" } } } },
  features: [{ uri: "groups/api/a.feature", name: "A" }],
  steps: [
    { keyword: "Given", expression: { kind: "cucumber", source: "root step" }, source: { file: "steps/r.ts" } },
    { keyword: "Given", expression: { kind: "cucumber", source: "api step" }, source: { file: "groups/api/a.ts" } },
  ],
  profile: { name: "default", source: "default", available: ["default"] },
  definitions: true,
});

const project: ConformanceProject = {
  name: "scope/sample",
  group: "scope",
  summary: "sample",
  files: {},
  expect: {
    model: {
      features: { "groups/api/a.feature": { node: "api", origin: "path" } },
      visible: { api: ["api step", "root step"], root: ["root step"] },
      profile: "default",
    },
    scenarios: [
      { file: "a.feature", title: "one", status: "passed" },
      { file: "a.feature", title: "two", status: "failed" },
    ],
    trace: ["x", "y"],
  },
  known: { jest: "no scoping yet" },
};

describe("summarizeModel and checkModel", () => {
  it("summarises placements, visible expressions, codes and the profile", () => {
    expect(summarizeModel(model)).toEqual({
      features: { "groups/api/a.feature": { node: "api", origin: "path" } },
      visible: { root: ["root step"], api: ["api step", "root step"] },
      diagnostics: [],
      profile: "default",
    });
  });

  it("accepts a model that agrees", () => {
    expect(checkModel(project, model)).toEqual([]);
  });

  it("says what disagrees", () => {
    const wrong: ConformanceProject = {
      ...project,
      expect: {
        model: {
          features: { "groups/api/a.feature": { node: "root", origin: "root" }, "gone.feature": { node: "root", origin: "root" } },
          visible: { api: ["root step"] },
          diagnostics: ["AM2108"],
          profile: "alt",
        },
        scenarios: [],
        trace: [],
      },
    };
    expect(checkModel(wrong, model)).toEqual([
      "feature groups/api/a.feature: expected root (root), got api (path)",
      "feature gone.feature is not in the model",
      "node api sees [api step | root step], expected [root step]",
      "diagnostics [], expected [AM2108]",
      "profile default, expected alt",
    ]);
    const unexpected = { ...project, expect: { ...project.expect, model: { features: {} } } };
    expect(checkModel(unexpected, model)).toEqual(["feature groups/api/a.feature is in the model but not expected"]);
  });

  it("skips the visible steps for a model loaded without definitions", () => {
    expect(checkModel(project, { ...model, definitions: false })).toEqual([]);
  });
});

describe("checkRun and judgeRun", () => {
  const good: HostRun = {
    scenarios: [
      { file: "a.feature", title: "two", status: "failed" },
      { file: "a.feature", title: "one", status: "passed" },
    ],
    trace: ["y", "x"],
  };

  it("accepts a run that agrees, in any order", () => {
    expect(checkRun(project, good)).toEqual([]);
  });

  it("lists scenarios that failed, did not run or were not expected, and a different trace", () => {
    const problems = checkRun(project, {
      scenarios: [
        { file: "a.feature", title: "one", status: "failed" },
        { file: "b.feature", title: "extra", status: "passed" },
      ],
      trace: ["x"],
    });
    expect(problems).toEqual([
      "a.feature :: one failed, expected passed",
      "a.feature :: two did not run",
      "b.feature :: extra ran but is not expected",
      "trace [x], expected [x, y]",
    ]);
  });

  it("expects a scenario a host shows differently to be shown that way on that host only", () => {
    const held = {
      ...project,
      expect: {
        ...project.expect,
        scenarios: [{ file: "a.feature", title: "held", status: "failed" as const, byHost: { vitest: "skipped" as const, jest: "passed" as const } }],
        trace: [],
      },
    };
    const shows = (status: "passed" | "failed" | "skipped"): HostRun => ({ scenarios: [{ file: "a.feature", title: "held", status }], trace: [] });
    expect(checkRun(held, shows("skipped"), "vitest")).toEqual([]);
    expect(checkRun(held, shows("passed"), "jest")).toEqual([]);
    expect(checkRun(held, shows("failed"), "standalone")).toEqual([]);
    expect(checkRun(held, shows("failed"), "vitest")).toEqual(["a.feature :: held failed, expected skipped"]);
    expect(checkRun(held, shows("skipped"))).toEqual(["a.feature :: held skipped, expected failed"]);
  });

  it("judges pass, fail, known and a stale known entry", () => {
    expect(judgeRun(project, "vitest", "manifest", good)).toMatchObject({ outcome: "pass" });
    const bad: HostRun = { scenarios: [], trace: [] };
    expect(judgeRun(project, "vitest", "manifest", bad)).toMatchObject({ outcome: "fail" });
    expect(judgeRun(project, "jest", "manifest", bad)).toEqual({
      project: "scope/sample",
      host: "jest",
      mode: "manifest",
      outcome: "known",
      detail: ["no scoping yet"],
    });
    const stale = judgeRun(project, "jest", "manifest", good);
    expect(stale.outcome).toBe("fail");
    expect(stale.detail?.[0]).toMatch(/no longer fails/u);
  });
});

describe("renderParityTable", () => {
  it("lays out a row per project and a column per host and mode", () => {
    const table = renderParityTable([
      { project: "scope/a", host: "vitest", mode: "manifest", outcome: "pass" },
      { project: "scope/a", host: "vitest", mode: "legacy", outcome: "known" },
      { project: "scope/b", host: "vitest", mode: "manifest", outcome: "fail" },
    ]);
    expect(table).toBe(
      [
        "| Case | vitest (manifest) | vitest (legacy) |",
        "| --- | --- | --- |",
        "| `scope/a` | pass | known |",
        "| `scope/b` | FAIL | n/a |",
        "",
      ].join("\n")
    );
  });
});
