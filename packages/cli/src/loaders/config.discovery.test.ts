import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineConfig } from "@autometa/config";
import { ProjectError } from "@autometa/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loadModuleMock = vi.hoisted(() => vi.fn());

vi.mock("./module-loader", () => ({
  loadModule: loadModuleMock,
}));

import { loadExecutorConfig } from "./config";

describe("loadExecutorConfig discovery", () => {
  const savedEnv = process.env.AUTOMETA_CONFIG;
  let base: string;

  const touch = (...parts: string[]): string => {
    const file = join(base, ...parts);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "export default {};\n");
    return file;
  };

  beforeEach(() => {
    delete process.env.AUTOMETA_CONFIG;
    base = realpathSync(mkdtempSync(join(tmpdir(), "autometa-config-discovery-")));
    loadModuleMock.mockReset();
    loadModuleMock.mockResolvedValue({
      default: defineConfig({
        default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } },
      }),
    });
  });

  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
    if (savedEnv === undefined) {
      delete process.env.AUTOMETA_CONFIG;
    } else {
      process.env.AUTOMETA_CONFIG = savedEnv;
    }
  });

  it("searches upward from cwd", async () => {
    const file = touch("app", "autometa.config.ts");
    mkdirSync(join(base, "app", "src", "deep"), { recursive: true });
    const loaded = await loadExecutorConfig(join(base, "app", "src", "deep"));
    expect(loaded.filePath).toBe(file);
    expect(loadModuleMock).toHaveBeenCalledWith(file, expect.anything());
  });

  it("finds a named config such as autometa.e2e.config.ts", async () => {
    const file = touch("autometa.e2e.config.ts");
    expect((await loadExecutorConfig(base)).filePath).toBe(file);
  });

  it("uses the config option, relative to cwd", async () => {
    touch("autometa.config.ts");
    const other = touch("other", "autometa.ci.config.ts");
    const loaded = await loadExecutorConfig(base, { configPath: "other/autometa.ci.config.ts" });
    expect(loaded.filePath).toBe(other);
  });

  it("uses AUTOMETA_CONFIG when no option is given", async () => {
    touch("autometa.config.ts");
    const other = touch("other", "autometa.config.ts");
    process.env.AUTOMETA_CONFIG = other;
    expect((await loadExecutorConfig(base)).filePath).toBe(other);
  });

  it("throws a ProjectError with AM1001 and exit code 2 for a missing explicit file", async () => {
    touch("autometa.config.ts");
    const failure = await loadExecutorConfig(base, { configPath: "missing.config.ts" }).catch(
      (error: unknown) => error
    );
    expect(ProjectError.isProjectError(failure)).toBe(true);
    expect((failure as ProjectError).code).toBe("AM1001");
    expect((failure as ProjectError).exitCode).toBe(2);
    expect((failure as ProjectError).message).toContain(join(base, "missing.config.ts"));
  });
});
