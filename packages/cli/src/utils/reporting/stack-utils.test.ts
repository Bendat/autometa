import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { formatStackLines } from "./stack-utils";

/** A folder holding one package with a source file, as the reporter's frames point at them. */
const root = mkdtempSync(join(tmpdir(), "autometa-stack-utils-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function packageFile(folder: string, name: string, file: string, extra: Record<string, unknown> = {}): string {
  const dir = join(root, folder);
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, ...extra }));
  const target = join(dir, "src", file);
  writeFileSync(target, "// source\n");
  return target;
}

const assertionsFile = packageFile("packages/assertions", "@autometa/assertions", "messages.ts");
const exampleStepFile = packageFile("examples/suite-tree-cafe", "@autometa/examples-suite-tree-cafe", "orders.steps.ts", {
  private: true,
});
const userFile = packageFile("shop", "shop-app", "steps.ts");

describe("formatStackLines", () => {
  it("keeps the project's frames and drops the framework's and Node's, whichever comes first", () => {
    const { lines, truncated } = formatStackLines(
      [
        `    at expectEqual (${assertionsFile}:12:9)`,
        `    at Object.<anonymous> (${userFile}:43:31)`,
        "    at runStep (node:internal/process/task_queues:95:5)",
      ],
      4
    );

    expect(truncated).toBe(false);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("steps.ts:43:31)");
  });

  it("keeps a private @autometa package's frames, since that package is a project", () => {
    const { lines } = formatStackLines(
      [`    at Then (${assertionsFile}:12:9)`, `    at Then (${exampleStepFile}:43:31)`],
      4
    );

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("orders.steps.ts:43:31)");
  });

  it("prints every frame when they are all the framework's", () => {
    const { lines, truncated } = formatStackLines(
      [`    at expectEqual (${assertionsFile}:12:9)`, `    at expectMore (${assertionsFile}:20:3)`],
      4
    );

    expect(truncated).toBe(false);
    expect(lines).toHaveLength(2);
  });

  it("cuts the project's frames to the limit and says more were left out", () => {
    const { lines, truncated } = formatStackLines(
      [
        `    at one (${userFile}:1:1)`,
        `    at two (${userFile}:2:1)`,
        `    at three (${userFile}:3:1)`,
      ],
      2
    );

    expect(truncated).toBe(true);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("steps.ts:2:1)");
  });
});
