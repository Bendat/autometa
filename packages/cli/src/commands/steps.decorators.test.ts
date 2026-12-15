import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { stepsProject } from "./steps";

/**
 * `autometa steps` on a step file that has decorators: a step registered below the decorated class is reported at the line
 * the file has it on, not at a line of the code the file was lowered to.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "steps-decorators");

const CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["suite.ts"] } },
});
`;

// The feature uses neither step, so the report lists both as unused, each with the line it is defined on.
const FEATURE = `Feature: Till

  Scenario: Nothing to ring up
    Given the till is closed
`;

/** The decorated class takes the first lines; each step stands below it, on the lines the tests expect. */
const suite = (decorated: string): string => `import { defineSuite } from "@autometa/suite-tree";

${decorated}

export const root = defineSuite({});
export const { Given } = root;

// A comment,
// and another.

Given("the till is open", () => {});

Given("the till is audited", () => {});
`;

const STANDARD = `function labelled(_value: unknown, context: ClassDecoratorContext): void {
  if (typeof context !== "object") {
    throw new Error("not a standard decorator");
  }
}

@labelled
export class Till {
  accessor total = 0;
  ring(amount: number): void {
    this.total += amount;
  }
}`;

const LEGACY = `function labelled(_target: unknown): void {}

function audited(_target: object, _key: string): void {}

@labelled
export class Till {
  @audited
  total = 0;
  ring(amount: number): void {
    this.total += amount;
  }
}`;

let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const write = (name: string, decorated: string, tsconfig?: object): string => {
  const root = join(base, name);
  mkdirSync(join(root, "features"), { recursive: true });
  writeFileSync(join(root, "autometa.config.ts"), CONFIG);
  writeFileSync(join(root, "features", "till.feature"), FEATURE);
  writeFileSync(join(root, "suite.ts"), suite(decorated));
  if (tsconfig) {
    writeFileSync(join(root, "tsconfig.json"), JSON.stringify(tsconfig));
  }
  return root;
};

const lineOf = (source: string, text: string): number => source.split("\n").findIndex((line) => line.includes(text)) + 1;

describe("stepsProject on a step file with decorators", () => {
  it.each([
    ["standard decorators", "standard", STANDARD, undefined],
    ["legacy decorators", "legacy", LEGACY, { compilerOptions: { experimentalDecorators: true } }],
  ])("reports a step below %s at its own line", async (_name, key, decorated, tsconfig) => {
    const root = write(key, decorated, tsconfig);
    const { env } = { env: { ...process.env } };
    delete env.AUTOMETA_ENVIRONMENT;
    const report = await stepsProject({ cwd: root, env });

    const source = suite(decorated);
    expect(report.unused.map((definition) => definition.file)).toEqual(["suite.ts", "suite.ts"]);
    const lines = report.unused.map((definition) => [definition.expression, definition.line]);
    expect(lines).toEqual([
      [{ kind: "cucumber", source: "the till is open" }, lineOf(source, 'Given("the till is open"')],
      [{ kind: "cucumber", source: "the till is audited" }, lineOf(source, 'Given("the till is audited"')],
    ]);
  });
});
