import { describe, expect, it } from "vitest";

import { isGlobPattern } from "./glob-pattern";

describe("isGlobPattern", () => {
  it.each(["features/@smoke/missing.feature", "features/a+b.feature", "features/a,b.feature", "features/x(1).feature", "features/nope.feature"])(
    "reads %s as a path",
    (pattern) => {
      expect(isGlobPattern(pattern)).toBe(false);
    }
  );

  it.each(["features/missing-*.feature", "features/{a,b}.feature", "features/@(a|b).feature", "features/a?.feature", "features/[ab].feature", "!features/x.feature"])(
    "reads %s as a glob",
    (pattern) => {
      expect(isGlobPattern(pattern)).toBe(true);
    }
  );
});
