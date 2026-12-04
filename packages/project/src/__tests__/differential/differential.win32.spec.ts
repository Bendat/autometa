import { vi } from "vitest";

import { runDifferential } from "./differential.shared";

// The oracle and the spec resolve paths with Node's `path`. Swap in the Windows implementation so the
// drive letters, backslashes and case rules are exercised on any machine.
vi.mock("node:path", async () => {
  const actual = await vi.importActual<typeof import("node:path")>("node:path");
  return { ...actual.win32, default: actual.win32 };
});

runDifferential("D:\\work\\project", "win32");

import { resolve as resolvePath } from "node:path";
import { expect, it } from "vitest";

it("runs the oracle with Windows paths", () => {
  expect(resolvePath("D:\\work\\project", "../..")).toBe("D:\\");
  expect(resolvePath("D:\\work\\project", "src/a.feature")).toBe("D:\\work\\project\\src\\a.feature");
});
