import { describe, expect, it } from "vitest";

import { checkPanelModule } from "./module.js";

describe("checkPanelModule", () => {
  const good = { default: { apiVersion: 1, register: () => undefined } };

  it("accepts a default export with apiVersion 1 and a register function", () => {
    const checked = checkPanelModule(good, "owners.mjs");
    expect(checked.ok).toBe(true);
  });

  it("refuses a module with no default export, and says what a panel module exports", () => {
    const checked = checkPanelModule({ register: () => undefined }, "owners.mjs");
    expect(checked).toEqual({
      ok: false,
      message: expect.stringMatching(
        /owners\.mjs has no default export.*apiVersion: 1.*register\(api\)/
      ),
    });
    expect(checkPanelModule(undefined, "x.mjs").ok).toBe(false);
    expect(checkPanelModule({ default: "text" }, "x.mjs").ok).toBe(false);
  });

  it("refuses a module that does not declare the API version it was written for", () => {
    const checked = checkPanelModule(
      { default: { register: () => undefined } },
      "owners.mjs"
    );
    expect(checked).toEqual({
      ok: false,
      message: expect.stringMatching(/does not declare the panel API version.*apiVersion: 1/),
    });
  });

  it("refuses a version this report does not offer, naming both", () => {
    for (const apiVersion of [2, 0, "1", 1.5]) {
      const checked = checkPanelModule(
        { default: { apiVersion, register: () => undefined } },
        "owners.mjs"
      );
      expect(checked).toEqual({
        ok: false,
        message: expect.stringMatching(
          /owners\.mjs was written for panel API version .*this report offers version 1/
        ),
      });
    }
  });

  it("refuses a module that has no register function", () => {
    const checked = checkPanelModule({ default: { apiVersion: 1 } }, "owners.mjs");
    expect(checked).toEqual({
      ok: false,
      message: expect.stringMatching(/has no register\(api\) function/),
    });
  });
});
