import { describe, expect, it } from "vitest";

import * as publicApi from "./index";

describe("public surface", () => {
  it("does not export the preflight's scope helper, which only verify uses", () => {
    expect(publicApi).not.toHaveProperty("feeds");
  });

  it("exports the env check, its schema and its two exit codes", () => {
    expect(publicApi.checkEnv).toBeTypeOf("function");
    expect(publicApi.ENV_CHECK_SCHEMA).toBe("autometa.env-check/v1");
    expect([publicApi.ENV_PARTIAL_EXIT_CODE, publicApi.ENV_UNAVAILABLE_EXIT_CODE]).toEqual([7, 78]);
  });

  it("exports runCli, the one entry the autometa command runs from both packages", () => {
    expect(typeof publicApi.runCli).toBe("function");
  });
});
