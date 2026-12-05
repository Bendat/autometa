import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineConfig } from "@autometa/config";
import { AM1002, ProjectError } from "@autometa/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loadModuleMock = vi.hoisted(() => vi.fn());

vi.mock("./module-loader", () => ({
  loadModule: loadModuleMock,
}));

import { loadExecutorConfig } from "./config";

describe("loadExecutorConfig load failures", () => {
  let base: string;
  let file: string;

  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), "autometa-config-load-")));
    file = join(base, "autometa.config.ts");
    writeFileSync(file, "export default {};\n");
    loadModuleMock.mockReset();
  });

  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  it("reports a config that throws while loading as AM1002 with exit code 3, naming the file", async () => {
    const cause = new Error("ORDERS_API_URL is not set");
    loadModuleMock.mockRejectedValue(cause);

    const failure = await loadExecutorConfig(base).catch((error: unknown) => error);

    expect(ProjectError.isProjectError(failure)).toBe(true);
    const error = failure as ProjectError;
    expect(error.code).toBe(AM1002);
    expect(error.exitCode).toBe(3);
    expect(error.cause).toBe(cause);
    expect(error.message).toBe(
      `AM1002 error: The config file "${file}" threw while loading: ORDERS_API_URL is not set`
    );
  });

  it("reports a thrown string too", async () => {
    loadModuleMock.mockRejectedValue("boom");
    const failure = (await loadExecutorConfig(base).catch((error: unknown) => error)) as ProjectError;
    expect(failure.code).toBe(AM1002);
    expect(failure.message).toContain("threw while loading: boom");
  });

  it("leaves a schema validation failure as it was: not AM1002, no exit code 3", async () => {
    let zodError: unknown;
    try {
      defineConfig({ default: { runner: "mocha", roots: { features: ["f"], steps: ["s"] } } } as never);
    } catch (error) {
      zodError = error;
    }
    expect(zodError).toBeInstanceOf(Error);
    loadModuleMock.mockRejectedValue(zodError);

    const failure = await loadExecutorConfig(base).catch((error: unknown) => error);

    expect(failure).toBe(zodError);
    expect(ProjectError.isProjectError(failure)).toBe(false);
  });
});
