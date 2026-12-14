import { join, resolve } from "node:path";

import { sharedState } from "@autometa/errors";
import { afterEach, describe, expect, it } from "vitest";

import * as root from "../index";

/** The state `@autometa/project` records the root in before it imports a step file (D-114): read here the way any package can. */
const projectRootState = sharedState<{ readonly root: string }>("@autometa/project/root", 1, "@autometa/autometa");

describe("projectRoot and fromProject on the root of @autometa/autometa (D-142)", () => {
  afterEach(() => {
    projectRootState.clear();
  });

  it("are exported from the root", () => {
    expect(typeof root.projectRoot).toBe("function");
    expect(typeof root.fromProject).toBe("function");
  });

  it("throw AM1111 outside a run", () => {
    expect(() => root.projectRoot()).toThrow(/^AM1111: .*during a run/u);
    expect(() => root.fromProject("openapi.json")).toThrow(/^AM1111: /u);
  });

  it("answer from the root the project package recorded, the way a step on any host sees it", () => {
    const folder = resolve("project-root-spec", "cafe");
    projectRootState.set({ root: folder });
    expect(root.projectRoot()).toBe(folder);
    expect(root.fromProject("data/x.json")).toBe(join(folder, "data", "x.json"));
  });
});
