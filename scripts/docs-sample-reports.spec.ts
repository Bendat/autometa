/**
 * The sample reports of the docs site (`docs-sample-reports.mjs`): what it runs, which failures it lets through, and that
 * the deploy publishes what it makes. The run itself is proved by CI, which runs the script on every pull request.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { parseCommandLine } from "../packages/report/src/command-line";
import { SAMPLE_REPORTS, runEnvironment, stepProblem } from "./docs-sample-reports.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string): string => readFileSync(join(repoRoot, path), "utf8");

const cafe = SAMPLE_REPORTS.find((report) => report.name === "cafe");
const steps = cafe?.steps({ work: "work", html: "out.html", commit: "abc" }) ?? [];
const [run, , coverage, report] = steps;

describe("the café's sample report", () => {
  it("is built with its groups, its coverage and links to the commit it ran", () => {
    const line = parseCommandLine(report?.args ?? []);
    expect(line.messages).toEqual([join("work", "run.ndjson")]);
    expect(line.project).toBe(join("work", "project.json"));
    expect(line.coverage).toEqual([join("work", "cafe.coverage.json")]);
    expect(line.sourceUrl).toContain("/blob/abc/examples/cafe-guide/{path}");
    expect(line.out).toBe("out.html");
  });

  it("is published when a scenario fails, and not when the run breaks", () => {
    const finished = () => '{"testRunFinished":{}}';
    expect(stepProblem(run!, 0, finished)).toBeUndefined();
    expect(stepProblem(run!, 1, finished)).toBeUndefined();
    expect(stepProblem(run!, 1, () => "")).toBe("did not finish its Messages stream");
    expect(stepProblem(run!, 2, finished)).toBe("exited with 2");
    expect(stepProblem(coverage!, 1)).toBe("exited with 1");
    expect(stepProblem(report!, 2)).toBe("exited with 2");
  });

  it("runs on the example's own servers and demo keys", () => {
    const env = { PATH: "p", CAFE_URL: "https://real", CAFE_API_KEY: "k", LOYALTY_URL: "https://real" };
    expect(runEnvironment(env)).toEqual({ PATH: "p" });
  });
});

describe("the load's sample report", () => {
  const load = SAMPLE_REPORTS.find((sample) => sample.name === "load");
  const [perf, build] = load?.steps({ work: "work", html: "out.html", commit: "abc" }) ?? [];

  it("is a load of the example's own config, built with links to the commit it ran", () => {
    expect(perf?.args.slice(0, 5)).toEqual(["perf", "-c", "load/autometa.config.ts", "-e", "load"]);
    expect(perf?.args).toContain(`messages:${join("work", "load.ndjson")}`);
    const line = parseCommandLine(build?.args ?? []);
    expect(line.messages).toEqual([join("work", "load.ndjson")]);
    expect(line.title).toBe("Sample: a load test of the café guide example");
    expect(line.sourceUrl).toContain("/blob/abc/examples/cafe-guide/load/{path}");
    expect(line.out).toBe("out.html");
  });

  it("is published when a threshold fails, and not when the load breaks", () => {
    const finished = () => '{"testRunFinished":{}}';
    expect(stepProblem(perf!, 0, finished)).toBeUndefined();
    expect(stepProblem(perf!, 8, finished)).toBeUndefined();
    expect(stepProblem(perf!, 8, () => "")).toBe("did not finish its Messages stream");
    expect(stepProblem(perf!, 1, finished)).toBe("exited with 1");
    expect(stepProblem(perf!, 2, finished)).toBe("exited with 2");
    expect(stepProblem(build!, 2)).toBe("exited with 2");
  });
});

describe("the sample reports on the site", () => {
  it("are built after the site and before it is published", () => {
    const deploy = read(".github/workflows/deploy.yaml");
    const at = ["pnpm build:docs", "pnpm docs:sample-reports", "peaceiris/actions-gh-pages"].map((text) => deploy.indexOf(text));
    expect(at).not.toContain(-1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("are each linked from the Sample reports page", () => {
    const page = read("documentation/website/docs/reference/technical/sample-reports.md");
    for (const { name } of SAMPLE_REPORTS) expect(page).toContain(`pathname:///reports/${name}/`);
  });
});
