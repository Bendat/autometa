import * as dtoPackage from "@autometa/dto-builder";
import { describe, expect, it } from "vitest";

import * as root from "../index";

/** What `@autometa/dto-builder` exported before the 1.0 builder (`Builder.of`, `with`, `edit`, `build`). */
const REMOVED = [
  "DtoBuilder",
  "DTO",
  "Property",
  "DefaultValueDecorators",
  "DtoDecoratorError",
];

describe("the builder on the umbrella", () => {
  it("exports Builder from the root, the same value as the package", () => {
    expect(root.Builder).toBe(dtoPackage.Builder);
    expect(typeof root.Builder.of).toBe("function");
  });

  it("exports one value, Builder, and none of the removed surface", () => {
    expect(Object.keys(dtoPackage)).toEqual(["Builder"]);
    for (const name of REMOVED) {
      expect(root, name).not.toHaveProperty(name);
    }
  });

  it("builds from the root import", () => {
    class CafeOrder extends root.Builder.of<{ customer: string; shots: number }>({ customer: "Ada", shots: 1 }) {
      double() {
        return this.with({ shots: 2 });
      }
    }
    expect(new CafeOrder().double().build()).toEqual({ customer: "Ada", shots: 2 });
  });
});
