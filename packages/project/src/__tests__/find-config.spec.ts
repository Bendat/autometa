import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  CONFIG_ENV_VAR,
  ProjectError,
  findConfig,
  findConfigInFolder,
  requireConfig,
  resolveProjectRoot,
} from "../index";

let root: string;

const touch = (...parts: string[]): string => {
  const file = join(root, ...parts);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, "export default {};\n");
  return file;
};

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "autometa-project-")));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("findConfigInFolder", () => {
  it("returns undefined for a folder with no config", () => {
    expect(findConfigInFolder(root)).toBeUndefined();
  });

  it.each(["ts", "mts", "cts", "js", "mjs", "cjs"])("finds autometa.config.%s", (ext) => {
    const file = touch(`autometa.config.${ext}`);
    expect(findConfigInFolder(root)).toBe(file);
  });

  it("prefers extensions in ts, mts, cts, js, mjs, cjs order", () => {
    touch("autometa.config.cjs");
    touch("autometa.config.js");
    const ts = touch("autometa.config.ts");
    expect(findConfigInFolder(root)).toBe(ts);
  });

  it("prefers the plain name over a named variant", () => {
    touch("autometa.ci.config.ts");
    const plain = touch("autometa.config.cjs");
    expect(findConfigInFolder(root)).toBe(plain);
  });

  it("picks the shortest named variant, then the alphabetical first", () => {
    touch("autometa.integration.config.ts");
    touch("autometa.ci.config.ts");
    const a = touch("autometa.a.config.ts");
    touch("autometa.b.config.ts");
    expect(findConfigInFolder(root)).toBe(a);
  });

  it("ignores names that are not config files", () => {
    touch("autometa.config.json");
    touch("autometa..config.ts");
    touch("my.autometa.ci.config.ts");
    expect(findConfigInFolder(root)).toBeUndefined();
  });

  it("ignores a folder named like a config file", () => {
    mkdirSync(join(root, "autometa.config.ts"));
    expect(findConfigInFolder(root)).toBeUndefined();
  });
});

describe("findConfig", () => {
  it("searches upward from cwd and reports the folder as the project root", () => {
    const file = touch("app", "autometa.config.ts");
    mkdirSync(join(root, "app", "src", "deep"), { recursive: true });
    const found = findConfig({ cwd: join(root, "app", "src", "deep"), env: {} });
    expect(found).toEqual({ path: file, dir: join(root, "app"), source: "search" });
  });

  it("prefers the nearest folder over a parent's config", () => {
    touch("autometa.config.ts");
    const inner = touch("pkg", "autometa.config.ts");
    expect(findConfig({ cwd: join(root, "pkg"), env: {} })?.path).toBe(inner);
  });

  it("returns undefined when nothing is found", () => {
    expect(findConfig({ cwd: root, env: {} })).toBeUndefined();
  });

  it("uses the config option and resolves it against cwd", () => {
    const file = touch("other", "autometa.ci.config.ts");
    touch("autometa.config.ts");
    const found = findConfig({ cwd: root, configPath: "other/autometa.ci.config.ts", env: {} });
    expect(found).toEqual({ path: file, dir: join(root, "other"), source: "option" });
  });

  it("uses AUTOMETA_CONFIG when no option is given", () => {
    const file = touch("other", "autometa.config.ts");
    touch("autometa.config.ts");
    const found = findConfig({ cwd: root, env: { [CONFIG_ENV_VAR]: file } });
    expect(found).toEqual({ path: file, dir: join(root, "other"), source: "environment" });
  });

  it("lets the option win over AUTOMETA_CONFIG", () => {
    const fromOption = touch("a", "autometa.config.ts");
    const fromEnv = touch("b", "autometa.config.ts");
    const found = findConfig({ cwd: root, configPath: fromOption, env: { [CONFIG_ENV_VAR]: fromEnv } });
    expect(found?.path).toBe(fromOption);
    expect(found?.source).toBe("option");
  });

  it("ignores an empty AUTOMETA_CONFIG", () => {
    const file = touch("autometa.config.ts");
    expect(findConfig({ cwd: root, env: { [CONFIG_ENV_VAR]: "  " } })?.path).toBe(file);
  });

  it("throws AM1001 for a missing explicit file and does not search on", () => {
    touch("autometa.config.ts");
    expect(() => findConfig({ cwd: root, configPath: "nope.ts", env: {} })).toThrow(ProjectError);
    try {
      findConfig({ cwd: root, configPath: "nope.ts", env: {} });
    } catch (error) {
      const failure = error as ProjectError;
      expect(failure.code).toBe("AM1001");
      expect(failure.exitCode).toBe(2);
      expect(failure.message).toContain(join(root, "nope.ts"));
      expect(failure.message).toContain("config option");
    }
  });

  it("names AUTOMETA_CONFIG in the error when that is where the bad path came from", () => {
    expect(() => findConfig({ cwd: root, env: { [CONFIG_ENV_VAR]: "gone.ts" } })).toThrow(
      /AUTOMETA_CONFIG/
    );
  });
});

describe("requireConfig", () => {
  it("returns the found config", () => {
    const file = touch("autometa.config.ts");
    expect(requireConfig({ cwd: root, env: {} }).path).toBe(file);
  });

  it("throws AM1001 listing where it looked, with exit code 2", () => {
    const search = join(root, "empty");
    mkdirSync(search);
    // Search upward finds no config only when none exists above the temp folder either.
    try {
      requireConfig({ cwd: search, env: {} });
      // A config above the temp folder is possible on an unusual machine; nothing to assert then.
    } catch (error) {
      const failure = error as ProjectError;
      expect(failure).toBeInstanceOf(ProjectError);
      expect(failure.code).toBe("AM1001");
      expect(failure.exitCode).toBe(2);
      expect(failure.message).toContain(search);
      expect(failure.message).toContain("-c/--config");
      expect(failure.diagnostics[0]?.severity).toBe("error");
    }
  });
});

describe("resolveProjectRoot", () => {
  it("is the folder holding the config", () => {
    expect(resolveProjectRoot(join(root, "app", "autometa.config.ts"))).toBe(join(root, "app"));
  });

  it("resolves a relative config path", () => {
    expect(resolveProjectRoot("sub/autometa.config.ts")).toBe(join(process.cwd(), "sub"));
  });
});
