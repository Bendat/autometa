/**
 * Integration playbook for group environments under the Vitest plugin
 * (run by `pnpm test:integration`).
 *
 * Each test runs Vitest with one of this example's configs, exactly as
 * `pnpm test:tags` / `pnpm test:directory` do, and asserts on the exit code,
 * the test counts and, for the negative case, the reported error. The feature
 * files check the inherited root steps and hook order from the inside.
 *
 * See README.md, "What this demonstrates", for the scenario-to-behaviour map.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const exampleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vitestEntry = path.join(exampleRoot, "node_modules", "vitest", "vitest.mjs");

const ANSI = /\u001b\[[0-9;]*m/g;

function vitestRun(config, hoistedScope) {
  const env = { ...process.env, NO_COLOR: "1", AUTOMETA_HOISTED_SCOPE: hoistedScope };
  delete env.FORCE_COLOR;
  // The reporter is named: Vitest 4 picks a shorter one, with no passed files, when it finds an AI agent's environment.
  const result = spawnSync(process.execPath, [vitestEntry, "run", "--config", config, "--reporter=default"], {
    cwd: exampleRoot,
    encoding: "utf8",
    env,
  });
  if (result.error) {
    throw result.error;
  }
  const output = `${result.stdout}\n${result.stderr}`.replace(ANSI, "");
  return { status: result.status, output, tests: parseTests(output) };
}

/** "Tests  1 failed | 2 passed (3)" -> { passed: 2, failed: 1, total: 3 } */
function parseTests(output) {
  const line = output.split("\n").find((candidate) => /^\s*Tests\s/.test(candidate));
  assert.ok(line, `expected a Vitest "Tests" summary line in:\n${output}`);
  const count = (label) => Number(new RegExp(`(\\d+) ${label}`).exec(line)?.[1] ?? 0);
  return {
    passed: count("passed"),
    failed: count("failed"),
    total: Number(/\((\d+)\)/.exec(line)?.[1] ?? 0),
  };
}

describe("the Vitest plugin runs group features with the inherited root steps and hooks", () => {
  test("tag scoping: an @scope(api:example) feature runs in the api environment with the root step and hook", () => {
    const run = vitestRun("vitest.tags.config.ts", "tag");
    assert.equal(run.status, 0, `expected exit code 0, output:\n${run.output}`);
    assert.deepEqual(run.tests, { passed: 1, failed: 0, total: 1 });
    assert.match(run.output, /✓ src\/features\/hoisted-tag\.feature/);
  });

  test("directory scoping: a feature under features/api/example runs in the api environment with the root step and hook", () => {
    const run = vitestRun("vitest.directory.config.ts", "directory");
    assert.equal(run.status, 0, `expected exit code 0, output:\n${run.output}`);
    assert.deepEqual(run.tests, { passed: 1, failed: 0, total: 1 });
    assert.match(run.output, /✓ src\/features\/api\/example\/hoisted-directory\.feature/);
  });
});

describe("inheritance is one way", () => {
  test("an api group step is undefined for a feature that runs in the root environment", () => {
    const run = vitestRun("vitest.negative.config.ts", "tag");
    assert.equal(run.status, 1, `expected exit code 1, output:\n${run.output}`);
    assert.deepEqual(run.tests, { passed: 0, failed: 1, total: 1 });
    assert.match(run.output, /No step definition matched/);
    assert.match(run.output, /'And the api group steps are loaded'/);
    // The root step before it matched and passed: a scenario fails when it reaches its first step with no definition, so
    // the error is the second step's only if the first one ran. (Vitest 4 no longer prints the error's step list.)
    assert.match(run.output, /No step definition matched:\s+'And the api group steps are loaded'/);
    assert.doesNotMatch(run.output, /No step definition matched:\s+'Given a root step exists'/);
  });
});
