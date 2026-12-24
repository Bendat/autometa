import { join, resolve } from "node:path";

import { clearSecrets, registerSecrets } from "@autometa/env";
import type { ScenarioView, ViewAttempt, ViewItem } from "@autometa/messages/view";
import { afterEach, describe, expect, it } from "vitest";

import { createRuntimeTerminal } from "../runtime/cli-runtime";
import { resolveCiProvider, type CiProvider } from "./ci-groups";

const workspace = resolve("/work/shop");
const root = join(workspace, "e2e");

const step = (over: Partial<ViewItem> = {}): ViewItem => ({
  kind: "step",
  keyword: "Then ",
  text: "the total is 5",
  status: "passed",
  location: { file: "features/orders.feature", line: 7 },
  logs: [{ level: "info", source: "console", text: "brewing", at: 0 }],
  attachments: [],
  ...over,
});

const view = (name: string, attempt: Partial<ViewAttempt> = {}, over: Partial<ScenarioView> = {}): ScenarioView => ({
  version: 1,
  feature: { keyword: "Feature", name: "Orders", uri: "features/orders.feature" },
  keyword: "Scenario",
  name,
  tags: [],
  attempts: [{ attempt: 0, status: "passed", durationMs: 12, items: [step()], logs: [], ...attempt }],
  ...over,
});

const failing = (message = "expected 5\nreceived 4, 50%: no"): ScenarioView =>
  view("a flat white", {
    status: "failed",
    items: [step({ status: "failed", logs: [], error: { name: "EnsureError", message, frames: [] } })],
  });

const render = (
  provider: CiProvider | undefined,
  views: readonly ScenarioView[],
  env: NodeJS.ProcessEnv = {},
  projectRoot: string = root
): string[] => {
  const lines: string[] = [];
  const report = createRuntimeTerminal({
    write: (line) => lines.push(line),
    root: projectRoot,
    terminal: { color: false, ...(provider ? { ciGroups: { provider, env, now: () => 1_700_000_000_500 } } : {}) },
  });
  for (const each of views) {
    report.scenario(each);
  }
  return lines;
};

const passedBlock = ["  ✓ Scenario: a long black (12 ms)", "    Then the total is 5", "        brewing"];

describe("resolveCiProvider", () => {
  it.each([
    [{ GITHUB_ACTIONS: "true" }, "github"],
    [{ GITLAB_CI: "true" }, "gitlab"],
    [{ TF_BUILD: "True" }, "azure"],
    [{}, undefined],
    [{ CI: "true", GITHUB_ACTIONS: "false", GITLAB_CI: "", TF_BUILD: "0" }, undefined],
  ])("auto reads %j", (env, provider) => {
    expect(resolveCiProvider(undefined, env)).toBe(provider);
    expect(resolveCiProvider("auto", env)).toBe(provider);
  });

  it("lets a setting override the environment", () => {
    expect(resolveCiProvider("off", { GITHUB_ACTIONS: "true" })).toBeUndefined();
    expect(resolveCiProvider("azure", { GITHUB_ACTIONS: "true" })).toBe("azure");
    expect(resolveCiProvider("gitlab", {})).toBe("gitlab");
  });
});

describe("CI log groups", () => {
  afterEach(() => clearSecrets());

  it.each<[CiProvider, string, string]>([
    ["github", "::group::✓ Orders › a long black (12 ms)", "::endgroup::"],
    ["azure", "##[group]✓ Orders › a long black (12 ms)", "##[endgroup]"],
    [
      "gitlab",
      "\u001b[0Ksection_start:1700000000:autometa_scenario_1[collapsed=true]\r\u001b[0K✓ Orders › a long black (12 ms)",
      "\u001b[0Ksection_end:1700000000:autometa_scenario_1\r\u001b[0K",
    ],
  ])("folds a passed scenario below its feature's heading: %s", (provider, open, close) => {
    expect(render(provider, [view("a long black")])).toEqual(["Feature: Orders", open, ...passedBlock, close]);
  });

  it("numbers GitLab sections so each is its own", () => {
    const starts = render("gitlab", [view("one"), view("two")]).filter((line) => line.includes("section_start"));
    expect(starts.map((line) => /autometa_scenario_\d+/u.exec(line)?.[0])).toEqual(["autometa_scenario_1", "autometa_scenario_2"]);
  });

  it("leaves a failed scenario open and annotates the failing step on GitHub", () => {
    const plain = render(undefined, [failing()]);
    expect(render("github", [failing()], { GITHUB_WORKSPACE: workspace })).toEqual([
      ...plain,
      "::error file=e2e/features/orders.feature,line=7,title=Orders › a flat white::EnsureError: expected 5%0Areceived 4, 50%25: no",
    ]);
  });

  it("keeps the project's own path without a workspace, and escapes the title", () => {
    const lines = render("github", [{ ...failing("no"), name: "a, b: c" }]);
    expect(lines.at(-1)).toBe("::error file=features/orders.feature,line=7,title=Orders › a%2C b%3A c::EnsureError: no");
  });

  it("annotates without a file a failure that has no place", () => {
    const bare = view("lost", { status: "failed", items: [], error: { name: "Error", message: "gone", frames: [] } });
    expect(render("github", [bare]).at(-1)).toBe("::error title=Orders › lost::Error: gone");
  });

  it.each<CiProvider>(["gitlab", "azure"])("writes a failed scenario as it is: %s", (provider) => {
    expect(render(provider, [failing()])).toEqual(render(undefined, [failing()]));
  });

  it("does not fold what did not pass without failing", () => {
    const skipped = view("later", { status: "skipped", reason: "not ready", items: [] });
    expect(render("github", [skipped])).toEqual(render(undefined, [skipped]));
  });

  it("names an outline's row by its values", () => {
    const row = view("sizes", {}, { keyword: "Example", example: { index: 0, values: { size: "large" } } });
    expect(render("azure", [row])).toContain("##[group]✓ Orders › sizes [size: large] (12 ms)");
  });

  it("masks a secret in the group title and the annotation", () => {
    registerSecrets({ TOKEN: "hunter2-secret" });
    const passed = render("github", [view("uses hunter2-secret")]);
    expect(passed.find((line) => line.startsWith("::group::"))).not.toContain("hunter2");
    const annotation = render("github", [failing("token hunter2-secret refused")]).at(-1) as string;
    expect(annotation).toContain("::error ");
    expect(annotation).not.toContain("hunter2");
  });

  it("masks a secret in the folders between the workspace and the project", () => {
    registerSecrets({ CUSTOMER: "customer-sensitive" });
    const projectRoot = join(workspace, "customer-sensitive", "e2e");
    const annotation = render("github", [failing("no")], { GITHUB_WORKSPACE: workspace }, projectRoot).at(-1) as string;
    expect(annotation).toMatch(/^::error file=[^,]*\/e2e\/features\/orders\.feature,line=7,/u);
    expect(annotation).not.toContain("customer-sensitive");
  });
});
