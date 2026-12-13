import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { describe, expect, it } from "vitest";
import * as errors from "../index";

/** Every relative module a file imports or re-exports from, as the file names it. */
const relativeSpecifiers = (source: string): string[] =>
  Array.from(source.matchAll(/(?:from|import)\s+["'](\.[^"']*)["']/gu)).map((match) => match[1] ?? "");

/** The `.ts` files a module reaches through relative imports, the module itself included. */
const reachableFrom = (entry: string, seen = new Set<string>()): Set<string> => {
  const file = resolve(entry);
  if (seen.has(file)) return seen;
  seen.add(file);
  const source = readFileSync(file, "utf8");
  for (const specifier of relativeSpecifiers(source)) {
    reachableFrom(join(dirname(file), specifier.endsWith(".ts") ? specifier : `${specifier}.ts`), seen);
  }
  return seen;
};

describe("package entrypoint", () => {
  it("re-exports the public API", () => {
    const {
      AutomationError,
      GherkinStepError,
      formatErrorCauses,
      formatErrorTree,
      printErrorTree,
      raise,
      safe,
      safeAsync,
    } = errors;

    expect(typeof AutomationError).toBe("function");
    expect(typeof GherkinStepError).toBe("function");
    expect(typeof formatErrorCauses).toBe("function");
    expect(typeof formatErrorTree).toBe("function");
    expect(typeof printErrorTree).toBe("function");
    expect(typeof raise).toBe("function");
    expect(typeof safe).toBe("function");
    expect(typeof safeAsync).toBe("function");
  });

  it("allows constructing and using the default AutomationError", () => {
    const cause = new Error("inner");
    const automationError = new errors.AutomationError("outer", { cause });

    expect(automationError.cause).toBe(cause);
    expect(errors.AutomationError.isAutomationError(automationError)).toBe(true);
  });

  it("stays browser-safe: no module it reaches imports a node: built-in", () => {
    const offenders = [...reachableFrom(join(__dirname, "..", "index.ts"))].filter((file) =>
      /from\s+["']node:/u.test(readFileSync(file, "utf8"))
    );
    expect(offenders.map((file) => file.slice(file.indexOf("/src/") + 1))).toEqual([]);
  });

  it("keeps the Node-only helpers off the main entry", () => {
    expect("isFrameworkStackFile" in errors).toBe(false);
  });
});

describe("node subpath", () => {
  it("exports the framework-frame helper", async () => {
    const node = await import("../node");
    expect(typeof node.isFrameworkStackFile).toBe("function");
    expect(node.isFrameworkStackFile("node:fs")).toBe(true);
  });
});
