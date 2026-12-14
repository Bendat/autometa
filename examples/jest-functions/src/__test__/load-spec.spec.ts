import { resolve } from "node:path";

import { loadSpec } from "@autometa/autometa/openapi";

// `loadSpec` bundles the spec with an ES-module-only library. Jest runs a test file in a vm
// context where a dynamic `import()` is not available, so loading must not depend on one.
describe("loadSpec under Jest", () => {
  it("loads a spec and finds its operation", async () => {
    const spec = await loadSpec("specs/pantry.yaml", { cwd: resolve(__dirname, "../..") });

    expect(spec.operation("getItem").path).toBe("/items/{id}");
    expect(spec.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});
