import { join, resolve } from "node:path";

import { isDiagnosticError, sharedState } from "@autometa/errors";
import { afterEach, describe, expect, it } from "vitest";

import { fromProject, projectRoot, projectRootState, recordProjectRoot } from "../project-root";

const root = resolve("project-root-spec", "cafe");

describe("projectRoot and fromProject", () => {
  afterEach(() => {
    projectRootState.clear();
  });

  describe("outside a run, before the root is recorded", () => {
    it("projectRoot throws AM1111 and says to call it during a run", () => {
      expect.assertions(4);
      try {
        projectRoot();
      } catch (error) {
        expect(isDiagnosticError(error)).toBe(true);
        expect((error as { code: string }).code).toBe("AM1111");
        expect((error as Error).message).toMatch(/^AM1111: /u);
        expect((error as Error).message).toMatch(/during a run/u);
      }
    });

    it("fromProject throws the same code, whatever it is given", () => {
      expect(() => fromProject("data", "x.json")).toThrow(/AM1111/u);
      expect(() => fromProject()).toThrow(/AM1111/u);
    });

    it("the message names what to do instead of the call that failed", () => {
      expect(() => projectRoot()).toThrow(/step, a hook or a file the project loads/u);
    });
  });

  describe("after the project's root is recorded", () => {
    it("projectRoot is the folder the loader recorded", () => {
      recordProjectRoot(root);
      expect(projectRoot()).toBe(root);
    });

    it("fromProject resolves its segments against that folder", () => {
      recordProjectRoot(root);
      expect(fromProject("data/x.json")).toBe(join(root, "data", "x.json"));
      expect(fromProject("data", "x.json")).toBe(join(root, "data", "x.json"));
    });

    it("fromProject with no segments is the root, and '..' leaves it as path.resolve does", () => {
      recordProjectRoot(root);
      expect(fromProject()).toBe(root);
      expect(fromProject("..", "other")).toBe(resolve(root, "..", "other"));
    });

    it("an absolute segment wins, as path.resolve decides", () => {
      recordProjectRoot(root);
      const absolute = resolve("elsewhere", "x.json");
      expect(fromProject(absolute)).toBe(absolute);
    });

    it("follows the root when the next load records another", () => {
      recordProjectRoot(root);
      const other = resolve("project-root-spec", "other");
      recordProjectRoot(other);
      expect(projectRoot()).toBe(other);
      expect(fromProject("a")).toBe(join(other, "a"));
    });

    it("reads the state every copy of the package shares", () => {
      projectRootState.set({ root });
      expect(projectRoot()).toBe(root);
    });
  });

  describe("with the config's OpenAPI specs (D-175)", () => {
    const specs = { cafe: { source: "specs/cafe.yaml" }, lenient: { source: "specs/lenient.yaml", validate: "warn" as const } };

    it("keeps them with the root, for a client that is given a spec by name", () => {
      recordProjectRoot(root, specs);
      expect(projectRootState.read()).toEqual({ root, openapiSpecs: specs });
    });

    it("keeps none when the config has no specs, so the state is the root alone", () => {
      recordProjectRoot(root, {});
      expect(projectRootState.read()).toEqual({ root });
      recordProjectRoot(root);
      expect(projectRootState.read()).toEqual({ root });
    });

    it("follows the next load: a project with other specs, or none, does not keep these", () => {
      recordProjectRoot(root, specs);
      recordProjectRoot(root);
      expect(projectRootState.read()?.openapiSpecs).toBeUndefined();
    });
  });

  describe("version of the shared state", () => {
    it("is 2, so a copy that records only { root } (version 1) is refused with AM1021, not read as a config with no specs", () => {
      const older = sharedState<{ readonly root: string }>("@autometa/project/root", 1, "an-older-copy");
      older.set({ root });
      expect.assertions(2);
      try {
        projectRootState.read();
      } catch (error) {
        expect(isDiagnosticError(error)).toBe(true);
        expect((error as { code?: string }).code).toBe("AM1021");
      } finally {
        older.clear();
      }
    });
  });
});
