import { afterEach, describe, expect, it } from "vitest";

import { clearMaskNames, registerMaskNames, registeredMaskNames } from "../mask-names";

describe("the names masked by config (reporting.mask)", () => {
  afterEach(() => clearMaskNames());

  it("starts empty", () => {
    expect(registeredMaskNames()).toEqual({ headers: [], query: [], fields: [] });
  });

  it("adds names, never removes one, and keeps each once", () => {
    registerMaskNames({ headers: ["X-Session-Id"], fields: ["**.password"] });
    registerMaskNames({ headers: ["x-session-id", "x-device"], query: ["api_token"], fields: ["**.password", "data.card.number"] });
    expect(registeredMaskNames()).toEqual({
      headers: ["x-session-id", "x-device"],
      query: ["api_token"],
      fields: ["**.password", "data.card.number"],
    });
  });

  it("keeps header and query names as written for query, lower case for headers", () => {
    registerMaskNames({ query: ["X-Custom-Sig"] });
    expect(registeredMaskNames().query).toEqual(["X-Custom-Sig"]);
  });

  it("ignores a category it is not given, and a value that is not a name", () => {
    registerMaskNames({ headers: [" ", "x-ok", 4 as never] });
    expect(registeredMaskNames().headers).toEqual(["x-ok"]);
  });

  it("is forgotten by clearMaskNames", () => {
    registerMaskNames({ fields: ["a"] });
    clearMaskNames();
    expect(registeredMaskNames().fields).toEqual([]);
  });
});
