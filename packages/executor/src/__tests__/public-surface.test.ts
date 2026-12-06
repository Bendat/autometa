import { describe, expect, it } from "vitest";

import * as publicApi from "../index";
import * as internalApi from "../internal";

describe("public surface", () => {
  it("keeps helpers that exist for other Autometa packages out of the public barrel", () => {
    expect(publicApi).not.toHaveProperty("createStepArgumentMatcher");
  });

  it("serves them from the internal module", () => {
    expect(typeof internalApi.createStepArgumentMatcher).toBe("function");
  });
});
