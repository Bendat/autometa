import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { main } from "./cli";

const SOURCE = `import { BeforeScenario, defineParameterType } from "@autometa/runner";

BeforeScenario(() => {});
defineParameterType({ name: "n", regex: /\\d+/, transform: Number });
`;

const MIGRATED = `import { Before, defineParameterType } from "@autometa/runner";

Before(() => {});
defineParameterType({ name: "n", regexp: /\\d+/, transformer: Number });
`;

const WITH_LEFTOVER = `import { BeforeRule } from "@autometa/runner";

BeforeRule(() => {});
`;

let dir: string;

function run(...args: string[]) {
  let stdout = "";
  let stderr = "";
  return main(args, {
    cwd: dir,
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
  }).then((code) => ({ code, stdout, stderr }));
}

function write(file: string, text: string) {
  const full = path.join(dir, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
}

function read(file: string) {
  return readFileSync(path.join(dir, file), "utf8");
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "codemod-"));
  write("src/steps.ts", SOURCE);
});

describe("v0-to-v1", () => {
  it("writes the migrated files and reports a summary", async () => {
    const { code, stdout } = await run("v0-to-v1", "src/**/*.ts");
    expect(code).toBe(0);
    expect(read("src/steps.ts")).toBe(MIGRATED);
    expect(stdout).toContain("changed 1.");
    expect(stdout).toContain("Leftovers: none.");
  });

  it("changes nothing on a second run", async () => {
    await run("v0-to-v1", "src/**/*.ts");
    const { code, stdout } = await run("v0-to-v1", "src/**/*.ts", "--dry-run");
    expect(code).toBe(0);
    expect(stdout).toContain("would change 0.");
    expect(read("src/steps.ts")).toBe(MIGRATED);
  });

  it("prints a unified diff and writes nothing with --dry-run", async () => {
    const { code, stdout } = await run("v0-to-v1", "src/**/*.ts", "--dry-run");
    expect(code).toBe(0);
    expect(read("src/steps.ts")).toBe(SOURCE);
    expect(stdout).toContain("--- a/src/steps.ts");
    expect(stdout).toContain("+++ b/src/steps.ts");
    expect(stdout).toContain("-BeforeScenario(() => {});");
    expect(stdout).toContain("+Before(() => {});");
  });

  it("runs only the selected rules", async () => {
    await run("v0-to-v1", "src/**/*.ts", "--only", "parameter-type-keys");
    expect(read("src/steps.ts")).toContain("BeforeScenario(() => {});");
    expect(read("src/steps.ts")).toContain("regexp: /\\d+/");
  });

  it("accepts a comma-separated --only list", async () => {
    await run("v0-to-v1", "src/**/*.ts", "--only", "hook-names,parameter-type-keys");
    expect(read("src/steps.ts")).toBe(MIGRATED);
  });

  it("lists the rules", async () => {
    const { code, stdout } = await run("v0-to-v1", "--list-rules");
    expect(code).toBe(0);
    expect(stdout).toContain("hook-names");
    expect(stdout).toContain("parameter-type-keys");
    expect(stdout).toContain("D-27");
  });

  it("reports leftovers with file:line, exits 0 by default and 4 with --strict", async () => {
    write("src/rule.ts", WITH_LEFTOVER);
    const lenient = await run("v0-to-v1", "src/**/*.ts");
    expect(lenient.code).toBe(0);
    expect(lenient.stdout).toContain("src/rule.ts:3:1  AM9001  [hook-names]");

    const strict = await run("v0-to-v1", "src/**/*.ts", "--strict");
    expect(strict.code).toBe(4);
  });

  it("prints the report as JSON", async () => {
    write("src/rule.ts", WITH_LEFTOVER);
    const { stdout } = await run("v0-to-v1", "src/**/*.ts", "--dry-run", "--report", "json");
    const report = JSON.parse(stdout);
    expect(report.dryRun).toBe(true);
    expect(report.changed).toEqual(["src/steps.ts"]);
    expect(report.leftovers).toEqual([
      expect.objectContaining({ code: "AM9001", file: "src/rule.ts", line: 3, rule: "hook-names" }),
    ]);
    expect(report.diff).toContain("+Before(() => {});");
  });

  it("exits 2 for an unknown rule, no globs, no matches and a bad report format", async () => {
    expect((await run("v0-to-v1", "src/**/*.ts", "--only", "nope")).code).toBe(2);
    expect((await run("v0-to-v1")).code).toBe(2);
    expect((await run("v0-to-v1", "missing/**/*.ts")).code).toBe(2);
    expect((await run("v0-to-v1", "src/**/*.ts", "--report", "xml")).code).toBe(2);
    expect((await run("nonsense")).code).toBe(2);
  });

  it("exits 3 when the tsconfig cannot be loaded", async () => {
    const { code, stderr } = await run("v0-to-v1", "src/**/*.ts", "--tsconfig", "nope.json");
    expect(code).toBe(3);
    expect(stderr).toContain("error:");
  });

  it("loads compiler options from a tsconfig", async () => {
    write("tsconfig.json", JSON.stringify({ compilerOptions: { target: "es2020" } }));
    const { code } = await run("v0-to-v1", "src/**/*.ts", "--tsconfig", "tsconfig.json");
    expect(code).toBe(0);
    expect(read("src/steps.ts")).toBe(MIGRATED);
  });
});
