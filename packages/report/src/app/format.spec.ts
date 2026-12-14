import { describe, expect, it } from "vitest";

import { splitTitle } from "./format.js";

describe("splitTitle", () => {
  it("takes a list of names in the closing parenthesis as the scope", () => {
    expect(splitTitle("places-service hardening (cdc-cities + api)")).toEqual({
      name: "places-service hardening",
      scope: ["cdc-cities", "api"],
    });
    expect(splitTitle("nightly (a, b, c)").scope).toEqual(["a", "b", "c"]);
  });

  it("leaves a title with no list as it is", () => {
    for (const title of ["", "nightly", "nightly (smoke)", "(a + b)", "x (a) (b)"]) {
      expect(splitTitle(title)).toEqual({ name: title, scope: [] });
    }
  });

  it("keeps thirty names, in order", () => {
    const names = Array.from({ length: 30 }, (_, at) => `m${at}`);
    expect(splitTitle(`p (${names.join(" + ")})`).scope).toEqual(names);
  });
});
