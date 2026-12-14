/**
 * Integration test for the report of this example (run by `pnpm test:integration`).
 *
 * It runs the real CLI (`autometa run --standalone --format messages`), lists the project (`autometa list --json`),
 * and builds the report with the real `autometa-report`, as a user would. The config names `report/owners.panel.ts`
 * under `reporting.report.panels`, so the report must carry that panel and the groups and modules of the project.
 * Drawing the report is tested in `packages/report` (`nodes-and-panels.spec.ts`), which builds this same panel.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const exampleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = (name, file) => path.join(exampleRoot, "node_modules", "@autometa", name, "dist", file);
const cliEntry = bin("cli", "bin.cjs");
const reportEntry = bin("report", "bin.cjs");

const out = mkdtempSync(path.join(tmpdir(), "modules-report-"));
// This file runs beside modules-playbook.test.mjs (node --test runs files at once), and both run `autometa run`
// in this project. Runs share the compiled-module cache of the project, and one run rewrites a file another
// is loading (AM1109, "Cannot find module .../__modules__.cjs"). Giving these runs a cache folder of their own
// keeps the two files apart without making the suite run one file at a time. The folder is inside this
// project's node_modules, because the compiled config finds `@autometa/core` from where it is written.
const cacheRoot = path.join(exampleRoot, "node_modules", ".cache");
mkdirSync(cacheRoot, { recursive: true });
const cacheDir = mkdtempSync(path.join(cacheRoot, "report-panels-"));
after(() => {
  rmSync(out, { recursive: true, force: true });
  rmSync(cacheDir, { recursive: true, force: true });
});

function node(entry, args) {
  const env = { ...process.env, NO_COLOR: "1", AUTOMETA_CACHE_DIR: cacheDir };
  delete env.FORCE_COLOR;
  const result = spawnSync(process.execPath, [entry, ...args], { cwd: exampleRoot, encoding: "utf8", env });
  if (result.error) {
    throw result.error;
  }
  return result;
}

/** The JSON the report file carries. */
const dataOf = (html) => {
  const match = /<script type="application\/json" id="autometa-data">(.*?)<\/script>/s.exec(html);
  assert.ok(match, "the report has its data block");
  return JSON.parse(match[1]);
};

describe("the report of the groups and modules example", () => {
  test("is one file that holds the run, the project's groups and modules, and the owners panel", () => {
    const run = path.join(out, "run.ndjson");
    const project = path.join(out, "project.json");
    const report = path.join(out, "report.html");

    const ran = node(cliEntry, ["run", "--standalone", "--format", `messages:${run}`, "-g", "brew-buddy", "-g", "backoffice"]);
    assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);

    const listed = node(cliEntry, ["list", "--json", "--groups", "--modules", "--features"]);
    assert.equal(listed.status, 0, listed.stderr);
    writeFileSync(project, listed.stdout);

    const built = node(reportEntry, [run, "--project", project, "-o", report]);
    assert.equal(built.status, 0, `${built.stdout}\n${built.stderr}`);
    assert.match(built.stdout, /6 scenarios, 6 passed, 0 failed/);

    const html = readFileSync(report, "utf8");
    const data = dataOf(html);
    // The structure comes from the project listing: two groups and the modules under them, nested as declared.
    assert.deepEqual(
      data.run.nodes.map((entry) => `${entry.kind}:${entry.id}`).sort(),
      [
        "group:backoffice",
        "group:brew-buddy",
        "module:backoffice/orders",
        "module:backoffice/orders/cancellations",
        "module:backoffice/reports",
        "module:brew-buddy/menu",
        "module:brew-buddy/orders",
        "root:root",
      ]
    );
    assert.equal(data.run.nodes.find((entry) => entry.id === "backoffice/orders/cancellations").parent, "backoffice/orders");
    // The panel the config names is bundled in: named relative to the working folder, with no path of this machine.
    assert.deepEqual(data.panels.map((panel) => panel.file), ["report/owners.panel.ts"]);
    assert.match(data.panels[0].code, /registerPanel/);
    assert.ok(!html.includes(exampleRoot.replaceAll("\\", "/")), "no absolute path of this machine in the report");
    assert.ok(!/<script[^>]+src=/.test(html), "nothing to fetch");
    // The tags the panel reads are in the run.
    const owners = new Set(data.run.scenarios.map((scenario) => scenario.labels.owner));
    assert.deepEqual([...owners].sort(), ["brew-team", "finance-team", "orders-team"]);
  });

  test("stops with AM3411 for a panel that declares an API version the report does not offer", () => {
    const run = path.join(out, "run-2.ndjson");
    const ran = node(cliEntry, ["run", "--standalone", "--format", `messages:${run}`, "-g", "brew-buddy"]);
    assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
    const panel = path.join(out, "future.panel.mjs");
    writeFileSync(panel, "export default { apiVersion: 99, register() {} };\n");
    const built = node(reportEntry, [run, "--panel", panel, "-o", path.join(out, "future.html")]);
    assert.equal(built.status, 2);
    assert.match(built.stderr, /AM3411/);
    assert.match(built.stderr, /future\.panel\.mjs was written for panel API version 99/);
  });
});
