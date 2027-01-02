import type { TestInfo } from "@playwright/test";
import { describe, expect, it } from "vitest";

import { inStep, runningTest, videoSetting } from "../ui/host";

const info = (video: unknown, retry = 0): TestInfo =>
  ({ project: { use: { video } }, retry, outputPath: (...parts: string[]) => ["/out", ...parts].join("/") }) as unknown as TestInfo;

describe("what the participants fixture reads from Playwright", () => {
  it("has no running test outside Playwright, and runs a step's body as it is", async () => {
    expect(runningTest()).toBeUndefined();
    expect(await inStep("customer › sign in", async () => 42)).toBe(42);
  });

  it.each([
    ["on", 0, true],
    ["retain-on-failure", 0, true],
    ["retain-on-first-failure", 0, true],
    ["retain-on-first-failure", 1, false],
    ["on-first-retry", 0, false],
    ["on-first-retry", 1, true],
    ["off", 0, false],
    [undefined, 0, false],
  ])("records video for %s on try %s: %s, as Playwright does for its own context", (mode, retry, records) => {
    expect(videoSetting(info(mode, retry)) !== undefined).toBe(records);
  });

  it("records into the test's output folder, at the project's size", () => {
    expect(videoSetting(info("on"))).toEqual({ dir: "/out/participant-videos" });
    expect(videoSetting(info({ mode: "on", size: { width: 640, height: 480 } }))).toEqual({
      dir: "/out/participant-videos",
      size: { width: 640, height: 480 },
    });
    expect(videoSetting(undefined)).toBeUndefined();
  });
});
