import { describe, expect, it, vi } from "vitest";

const { skip } = vi.hoisted(() => ({ skip: vi.fn() }));

vi.mock("@playwright/test", () => {
  const test = Object.assign(vi.fn(), {
    describe: Object.assign(vi.fn(), { skip: vi.fn(), only: vi.fn() }),
    skip,
    only: vi.fn(),
    beforeAll: vi.fn(),
    afterAll: vi.fn(),
    beforeEach: vi.fn(),
    afterEach: vi.fn(),
    info: vi.fn(() => ({ title: "t" })),
    setTimeout: vi.fn(),
  });
  // `extend` hands back a test that is the same mock, so the runtime's calls land on the functions above.
  Object.assign(test, { extend: vi.fn(() => test) });
  return { test, expect: vi.fn() };
});

import { playwrightRuntime } from "../index";

describe("the Playwright runtime", () => {
  it("skips the running test with the reason, so a scenario that ended pending is not reported as passed", () => {
    playwrightRuntime.skipCurrentTest?.("SHOP_OPEN is not set");
    expect(skip).toHaveBeenCalledWith(true, "SHOP_OPEN is not set");
  });

  it("declares a scenario the executor will not run as skipped, with its reason for a reporter to read", () => {
    playwrightRuntime.test.skipWithReason?.("order a coffee", "tag-filter");
    expect(skip).toHaveBeenCalledWith("order a coffee", { annotation: { type: "skip", description: "tag-filter" } }, expect.any(Function));
  });
});
