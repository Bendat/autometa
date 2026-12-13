import { describe, expect, it } from "vitest";

import * as publicApi from "./index";

describe("public surface", () => {
  it("does not export the preflight's scope helper, which only verify uses", () => {
    expect(publicApi).not.toHaveProperty("feeds");
  });

  it("exports runCli, the one entry the autometa command runs from both packages", () => {
    expect(typeof publicApi.runCli).toBe("function");
  });
});
