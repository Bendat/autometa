import { describe, expect, it } from "vitest";

import * as publicApi from "./index";

describe("public surface", () => {
  it("does not export the preflight's scope helper, which only verify uses", () => {
    expect(publicApi).not.toHaveProperty("feeds");
  });
});
