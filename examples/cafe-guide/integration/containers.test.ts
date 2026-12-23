import { describe, expect, it } from "vitest";

// The example of the injection reference page. It asserts what the page says as it loads.
describe("the containers of the injection reference page", () => {
  it("shares a parent's singleton, and builds a child's own when the child registers it", async () => {
    await expect(import("./how-to/till")).resolves.toBeDefined();
  });
});
