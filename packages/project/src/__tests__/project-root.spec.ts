import { join, resolve } from "node:path";

import { isDiagnosticError } from "@autometa/errors";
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
});
