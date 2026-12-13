/**
 * Integration playbook for group environments (run by `pnpm test:integration`).
 *
 * Every test runs the real CLI (`autometa run --standalone`) against this
 * example, exactly as a user would, and asserts on what can be observed from
 * the outside: the exit code, the run summary, which scenarios ran, and the
 * `[lifecycle] <scenario> :: <entry>` lines that the example's hooks print with
 * `console.log`.
 *
 * The feature files assert the same behaviour from the inside (each scenario
 * checks its own lifecycle, app and audit log), so a regression fails both the
 * scenario and the expectations below. The hooks' print-out is what lets this
 * file check `After` order, which no step can observe.
 *
 * The standalone runtime captures the console while a hook or step runs, so each
 * `[lifecycle]` line is not printed where it is made: it is a log entry of the
 * hook that made it, and the report shows it indented under that hook, when the
 * scenario ends. The lines are therefore read where they appear, indented under
 * their hooks, in the order the hooks ran (the report lists a scenario's hooks and
 * their entries in time order), not at the start of a line.
 *
 * See README.md, "What this demonstrates", for the scenario-to-behaviour map.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const exampleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// pnpm links the `autometa` bin at install time, before the workspace is built,
// so in a fresh checkout (CI) `node_modules/.bin/autometa` can be missing. Run
// the built CLI entry point directly instead.
const cliEntry = path.join(exampleRoot, "node_modules", "@autometa", "cli", "dist", "bin.cjs");

const ANSI = /\u001b\[[0-9;]*m/g;

function autometaRun(...args) {
  const env = { ...process.env, NO_COLOR: "1" };
  delete env.FORCE_COLOR;
  const result = spawnSync(process.execPath, [cliEntry, "run", "--standalone", ...args], {
    cwd: exampleRoot,
    encoding: "utf8",
    env,
  });
  if (result.error) {
    throw result.error;
  }
  const output = `${result.stdout}\n${result.stderr}`.replace(ANSI, "");
  return {
    status: result.status,
    output,
    summary: parseSummary(output),
    scenarios: parseScenarios(output),
    lifecycle: parseLifecycle(output),
  };
}

/** "Environment: default | Total: 3 | Passed: 3 | ..." -> { total: 3, passed: 3 } */
function parseSummary(output) {
  const line = output.split("\n").find((candidate) => candidate.includes("Total:"));
  assert.ok(line, `expected a run summary line in:\n${output}`);
  const count = (label) => Number(new RegExp(`${label}: (\\d+)`).exec(line)?.[1] ?? 0);
  return { total: count("Total"), passed: count("Passed"), failed: count("Failed") };
}

/** "✓ Scenario: <name> (3 ms)" lines -> { passed: [...], failed: [...] } (sorted) */
function parseScenarios(output) {
  const passed = [];
  const failed = [];
  for (const match of output.matchAll(/^\s*([✓✗]) Scenario: (.+?) \(\d+(?:\.\d+)? ms\)\s*$/gmu)) {
    (match[1] === "✓" ? passed : failed).push(match[2]);
  }
  return { passed: passed.sort(), failed: failed.sort() };
}

/**
 * "[lifecycle] <scenario> :: <entry>" lines -> Map(scenario -> entries in order). The lines are the report's: indented
 * under the hook that logged them, so an indent is allowed before the marker.
 */
function parseLifecycle(output) {
  const byScenario = new Map();
  for (const match of output.matchAll(/^[ \t]*\[lifecycle\] (.+) :: (\S+)[ \t]*$/gm)) {
    const entries = byScenario.get(match[1]) ?? [];
    entries.push(match[2]);
    byScenario.set(match[1], entries);
  }
  return byScenario;
}

function assertPassed(run, expectedScenarios) {
  assert.equal(run.status, 0, `expected exit code 0, output:\n${run.output}`);
  assert.deepEqual(run.scenarios, { passed: [...expectedScenarios].sort(), failed: [] });
  assert.deepEqual(run.summary, {
    total: expectedScenarios.length,
    passed: expectedScenarios.length,
    failed: 0,
  });
}

function assertLifecycle(run, expectedScenarios, expectedEntries) {
  assert.deepEqual([...run.lifecycle.keys()].sort(), [...expectedScenarios].sort());
  for (const scenario of expectedScenarios) {
    assert.deepEqual(
      run.lifecycle.get(scenario),
      expectedEntries,
      `lifecycle of "${scenario}"`
    );
  }
}

const BREW_BUDDY_SCENARIOS = [
  "Discover brew-buddy/menu steps and features",
  "Each scenario gets its own world and app",
  "Discover brew-buddy/orders steps and features",
];

const BACKOFFICE_SCENARIOS = [
  "Discover backoffice/reports steps and features",
  "Discover backoffice/orders steps and features",
  "Discover backoffice/orders/cancellations steps and features",
];

// Root hooks are inherited by every group and run exactly once per scenario.
// With equal `order`, inherited hooks run before the group's own `Before`
// hooks, and teardown unwinds setup: the group's `After` runs before the root's.
const BREW_BUDDY_LIFECYCLE = ["root:before", "brew-buddy:before", "brew-buddy:after", "root:after"];

// The backoffice `Before` hook sets `order: 1`, so it runs before the
// inherited root hook (default order 5). Its `After` has the default
// order, so it unwinds the root's setup and runs before the root `After`.
const BACKOFFICE_LIFECYCLE = ["backoffice:before", "root:before", "backoffice:after", "root:after"];

describe("group environments inherit root steps, hooks, parameter types and facets", () => {
  test("-g brew-buddy: root hooks run once per scenario around the group's hooks; the group's own app fixture is used", () => {
    const run = autometaRun("-g", "brew-buddy");
    assertPassed(run, BREW_BUDDY_SCENARIOS);
    assertLifecycle(run, BREW_BUDDY_SCENARIOS, BREW_BUDDY_LIFECYCLE);
  });

  test("-g backoffice: the same root hooks and steps apply in a second group; an explicit order still wins", () => {
    const run = autometaRun("-g", "backoffice");
    assertPassed(run, BACKOFFICE_SCENARIOS);
    assertLifecycle(run, BACKOFFICE_SCENARIOS, BACKOFFICE_LIFECYCLE);
  });
});

describe("selection with -g / -m keeps the inherited behaviour", () => {
  test("-g backoffice -m reports runs only the reports module, with the root hooks", () => {
    const run = autometaRun("-g", "backoffice", "-m", "reports");
    const scenarios = ["Discover backoffice/reports steps and features"];
    assertPassed(run, scenarios);
    assertLifecycle(run, scenarios, BACKOFFICE_LIFECYCLE);
  });

  test("-m brew-buddy/menu runs only the menu module, with the root hooks", () => {
    const run = autometaRun("-m", "brew-buddy/menu");
    const scenarios = [
      "Discover brew-buddy/menu steps and features",
      "Each scenario gets its own world and app",
    ];
    assertPassed(run, scenarios);
    assertLifecycle(run, scenarios, BREW_BUDDY_LIFECYCLE);
  });

  test("a hoisted feature scoped with @scope(backoffice:reports) runs in the backoffice environment, with the root hooks", () => {
    const run = autometaRun(
      "-g",
      "backoffice",
      "-m",
      "reports",
      "src/features/hoisted-with-grouped-steps.feature"
    );
    const scenarios = ["Grouped-only step execution for a hoisted feature"];
    assertPassed(run, scenarios);
    assertLifecycle(run, scenarios, BACKOFFICE_LIFECYCLE);
  });
});

describe("group-local steps stay in their group", () => {
  test("a brew-buddy step used in a backoffice feature is undefined and fails the run", () => {
    const run = autometaRun(
      "src/groups/backoffice/reports/.negative/brew-buddy-step-in-backoffice.feature"
    );
    const scenario = "A step from another group is undefined";

    assert.equal(run.status, 1, `expected exit code 1, output:\n${run.output}`);
    assert.deepEqual(run.scenarios, { passed: [], failed: [scenario] });
    assert.deepEqual(run.summary, { total: 1, passed: 0, failed: 1 });
    // The inherited root step still matches; only the other group's step is undefined.
    assert.match(run.output, /✓ Given the common steps are loaded/);
    assert.match(run.output, /✗ And the brew-buddy app is available/);
    assert.match(run.output, /No step definition matched/);
    // The scenario ran in the backoffice environment, root hooks included.
    assertLifecycle(run, [scenario], BACKOFFICE_LIFECYCLE);
  });
});
