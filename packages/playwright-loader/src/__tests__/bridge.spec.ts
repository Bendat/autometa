import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PLAYWRIGHT_LEGACY_ENV_VAR, generateBridgeCode } from "../bridge-generator";
import type { ProjectHandle } from "@autometa/project/runtime";

import { explicitFiles, isNotStepFile } from "../runtime";

const root = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "discovery", "app", "deep");
const FEATURE = "Feature: Deep\n  Scenario: S\n    Given a step\n";
const featurePath = join(root, "deep.feature");

describe("the bridge that asks the project", () => {
  const saved = process.env[PLAYWRIGHT_LEGACY_ENV_VAR];
  beforeEach(() => {
    delete process.env[PLAYWRIGHT_LEGACY_ENV_VAR];
  });
  afterEach(() => {
    if (saved === undefined) {
      delete process.env[PLAYWRIGHT_LEGACY_ENV_VAR];
    } else {
      process.env[PLAYWRIGHT_LEGACY_ENV_VAR] = saved;
    }
  });

  it("generates a module that calls loadFeature and pastes nothing about the project", () => {
    const code = generateBridgeCode(featurePath, FEATURE, root);
    expect(code).toContain("await loadFeature({");
    expect(code).toContain("import(pathToFileURL(file).href)");
    // The module uses forward slashes on every platform.
    expect(code).toContain(JSON.stringify(featurePath.replace(/\\/gu, "/")));
    expect(code).toContain(JSON.stringify(root.replace(/\\/gu, "/")));
    // The legacy module carried the step patterns, the debug dump and the resolved roots.
    expect(code).not.toContain("loadStepModules");
    expect(code).not.toContain("found-steps");
    expect(code).not.toContain("stepPatterns");
  });

  it("does not read the config when it generates, so a missing config is the test's failure", () => {
    expect(() => generateBridgeCode(join(root, "x.feature"), FEATURE, join(root, "nowhere"))).not.toThrow();
  });

  it("imports the runtime by a file URL, so it resolves wherever the feature file is, also on Windows", () => {
    const line = generateBridgeCode(featurePath, FEATURE, root)
      .split("\n")
      .find((candidate) => candidate.includes("import { loadFeature } from "));
    expect(line).toBeDefined();
    const specifier = JSON.parse((line ?? "").slice((line ?? "").indexOf("from ") + "from ".length, (line ?? "").lastIndexOf(";"))) as string;
    expect(specifier.startsWith("file://")).toBe(true);
    expect(specifier).toContain("runtime.");
  });

  it("keeps the runtime tag filter override the legacy bridge had", () => {
    const code = generateBridgeCode(featurePath, FEATURE, root);
    expect(code).toContain("AUTOMETA_TAGS");
    expect(code).toContain("CUCUMBER_FILTER_TAGS");
  });

  it("generates the legacy bridge for legacy: true or AUTOMETA_PLAYWRIGHT_LEGACY, and the option wins", () => {
    expect(generateBridgeCode(featurePath, FEATURE, root, { legacy: true })).toContain("found-steps");

    process.env[PLAYWRIGHT_LEGACY_ENV_VAR] = "1";
    expect(generateBridgeCode(featurePath, FEATURE, root)).toContain("found-steps");
    expect(generateBridgeCode(featurePath, FEATURE, root, { legacy: false })).toContain("await loadFeature({");

    process.env[PLAYWRIGHT_LEGACY_ENV_VAR] = "off";
    expect(generateBridgeCode(featurePath, FEATURE, root)).toContain("await loadFeature({");
  });
});

describe("files a steps root can match that are not step files", () => {
  it("skips dependencies and the project's own test files", () => {
    expect(isNotStepFile("/p/node_modules/dep/index.js")).toBe(true);
    expect(isNotStepFile("C:\\p\\node_modules\\dep\\index.js")).toBe(true);
    expect(isNotStepFile("/p/steps/login.steps.spec.ts")).toBe(true);
    expect(isNotStepFile("/p/steps/login.test.ts")).toBe(true);
  });

  it("keeps step files, including ones whose folder is named like a test", () => {
    expect(isNotStepFile("/p/steps/login.steps.ts")).toBe(false);
    expect(isNotStepFile("/p/spec/login.steps.ts")).toBe(false);
    expect(isNotStepFile("/p/steps/attestation.ts")).toBe(false);
    expect(isNotStepFile("/p/steps/test.ts")).toBe(false);
  });
});

describe("single Windows separators", () => {
  it("excludes a dependency whose path has single backslashes, and keeps a step file under a folder named like a test", () => {
    expect(isNotStepFile("C:\\p\\node_modules\\dep\\index.js")).toBe(true);
    expect(isNotStepFile("C:\\p\\steps\\login.test.ts")).toBe(true);
    // The folder is `checkout.spec.d`, the file is a step file: only the file's own name counts.
    expect(isNotStepFile("C:\\p\\checkout.spec.d\\login.steps.ts")).toBe(false);
    expect(isNotStepFile("/p/checkout.test.d/login.steps.ts")).toBe(false);
  });
});

describe("files the config names explicitly", () => {
  // Native paths, as the host passes them: `C:\\p\\...` on Windows, `/p/...` elsewhere.
  const projectRoot = resolve("/p");
  const at = (...parts: string[]): string => resolve(projectRoot, ...parts);
  const forward = (file: string): string => file.replace(/\\/gu, "/");
  const project = (steps: string[], events: string[] = []): ProjectHandle =>
    ({ root: projectRoot, model: { config: { data: { roots: { steps }, events } } } }) as unknown as ProjectHandle;

  it("lists a file entry (no glob, a code extension) and leaves folders and globs out", () => {
    const explicit = explicitFiles(project(["node_modules/@org/steps/index.js", "steps", "src/**/*.steps.ts", "README.md"], ["node_modules/@org/events/index.ts"]));
    expect([...explicit].sort()).toEqual(
      [forward(at("node_modules", "@org", "events", "index.ts")), forward(at("node_modules", "@org", "steps", "index.js"))].sort()
    );
  });

  it("keeps an explicitly named dependency or test file, and still skips one a folder glob finds", () => {
    const explicit = explicitFiles(project(["node_modules/@org/steps/index.js", "shared/login.spec.ts", "steps"]));
    expect(isNotStepFile(at("node_modules", "@org", "steps", "index.js"), explicit)).toBe(false);
    expect(isNotStepFile(at("shared", "login.spec.ts"), explicit)).toBe(false);
    // Found by the `steps` folder: a dependency, not named.
    expect(isNotStepFile(at("steps", "node_modules", "dep", "index.js"), explicit)).toBe(true);
    expect(isNotStepFile(at("steps", "login.spec.ts"), explicit)).toBe(true);
  });

  it("copes with a config that has no roots or events", () => {
    expect(explicitFiles({ root: projectRoot, model: { config: {} } } as unknown as ProjectHandle).size).toBe(0);
  });
});
