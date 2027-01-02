/**
 * The docs site's sample reports: real runs of the examples, each built into one Autometa Report under
 * `documentation/website/build/reports/<name>/`. The deploy runs this after `pnpm build:docs`, and CI runs it on every
 * pull request. Locally: `pnpm docs:sample-reports` (after `pnpm install`).
 *
 * Options: `--out <dir>` (default: the site's `reports` folder) and `--skip-build` (the packages are built already).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The binaries, by path: pnpm links no `.bin` entry for a package that was not built when it installed. */
const CLI = join("node_modules", "@autometa", "autometa", "dist", "bin.cjs");
const REPORT = join("node_modules", "@autometa", "report", "dist", "bin.cjs");

/**
 * One entry for each report the site serves: the folder it is served from, the project it runs, and the commands that
 * make it. `work` is a scratch folder, `html` the report to write and `commit` the revision source links point at.
 * A command's `exitCodes` are the ones that still leave something to report (default: `0` only).
 */
export const SAMPLE_REPORTS = [
  {
    name: "cafe",
    project: "examples/cafe-guide",
    steps: ({ work, html, commit }) => {
      const stream = join(work, "run.ndjson");
      const listing = join(work, "project.json");
      return [
        // A failed scenario (exit 1) is something the report shows, not a reason to lose the docs deploy.
        { bin: CLI, args: ["run", "--standalone", "--format", `messages:${stream}`], exitCodes: [0, 1], finishes: stream },
        { bin: CLI, args: ["list", "--json", "--groups", "--modules", "--features"], stdout: listing },
        { bin: CLI, args: ["coverage", "openapi", "--messages", stream, "--out", work] },
        {
          bin: REPORT,
          args: [
            stream,
            "--project",
            listing,
            "--coverage",
            join(work, "cafe.coverage.json"),
            "--title",
            "Sample: the café guide example",
            "--source-url",
            `https://github.com/Bendat/autometa/blob/${commit}/examples/cafe-guide/{path}#L{line}`,
            "--out",
            html,
          ],
        },
      ];
    },
  },
  {
    name: "load",
    project: "examples/cafe-guide",
    steps: ({ work, html, commit }) => {
      const stream = join(work, "load.ndjson");
      return [
        // About half a minute of load on the café the run starts itself. A failed threshold (exit 8) is something the
        // report shows; any other failure is not.
        {
          bin: CLI,
          args: ["perf", "-c", "load/autometa.config.ts", "-e", "load", "--format", `messages:${stream}`],
          exitCodes: [0, 8],
          finishes: stream,
        },
        {
          bin: REPORT,
          args: [
            stream,
            "--title",
            "Sample: a load test of the café guide example",
            "--source-url",
            `https://github.com/Bendat/autometa/blob/${commit}/examples/cafe-guide/load/{path}#L{line}`,
            "--out",
            html,
          ],
        },
      ];
    },
  },
];

/**
 * The environment of a run. The reports are public, so nothing of the caller's can point the café at a real service or
 * give it a real key: the example's own `.env` and loopback servers are all it sees.
 */
export function runEnvironment(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !/^(?:CAFE_|LOYALTY_)/u.test(name)));
}

/** Why a step's result is not good enough to carry on, or `undefined` when it is. */
export function stepProblem(step, status, read = (file) => readFileSync(file, "utf8")) {
  if (!(step.exitCodes ?? [0]).includes(status)) return `exited with ${status}`;
  // An exit of 1 is also what a crash gives: a run that did not reach its end has no report to publish.
  if (step.finishes !== undefined && !read(step.finishes).includes('"testRunFinished"')) {
    return "did not finish its Messages stream";
  }
  return undefined;
}

function run(command, args, options) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  return result;
}

/** Builds what the projects need and nothing else: JavaScript only, as CI type-checks in its own jobs. */
function buildPackages(reports) {
  const filters = reports.map(({ project }) => `--filter={./${project}}^...`);
  const { status } = run("pnpm", ["exec", "turbo", "run", "build", "--only", ...filters], {
    cwd: repoRoot,
    shell: process.platform === "win32",
  });
  if (status !== 0) throw new Error(`Building the packages exited with ${status}`);
}

function buildReport(report, out) {
  const cwd = join(repoRoot, report.project);
  const work = mkdtempSync(join(tmpdir(), `autometa-sample-${report.name}-`));
  const html = join(out, report.name, "index.html");
  try {
    mkdirSync(dirname(html), { recursive: true });
    rmSync(html, { force: true });
    const env = runEnvironment(process.env);
    const commit = process.env.GITHUB_SHA ?? "main";
    for (const step of report.steps({ work, html, commit })) {
      const result = run(process.execPath, [step.bin, ...step.args], {
        cwd,
        env,
        ...(step.stdout === undefined ? {} : { stdio: ["inherit", "pipe", "inherit"], maxBuffer: 64 * 1024 * 1024 }),
      });
      const problem = stepProblem(step, result.status);
      if (problem !== undefined) throw new Error(`Sample report "${report.name}": ${step.args[0]} ${problem}`);
      if (step.stdout !== undefined) writeFileSync(step.stdout, result.stdout);
    }
    if (!existsSync(html)) throw new Error(`Sample report "${report.name}": no report at ${html}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function main(argv) {
  const { values } = parseArgs({ args: argv, options: { out: { type: "string" }, "skip-build": { type: "boolean" } } });
  const out = resolve(values.out ?? join(repoRoot, "documentation", "website", "build", "reports"));
  if (values["skip-build"] !== true) buildPackages(SAMPLE_REPORTS);
  for (const report of SAMPLE_REPORTS) buildReport(report, out);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
