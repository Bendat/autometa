import { afterEach, describe, expect, it, vi } from "vitest";

describe("the autometa command from @autometa/autometa", () => {
  const argv = process.argv;

  afterEach(() => {
    process.argv = argv;
    process.exitCode = undefined;
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("exits 2 for an unknown option, as the command from @autometa/cli does", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    process.argv = ["node", "autometa", "--no-such-option"];

    await import("../bin");

    await vi.waitFor(() => expect(process.exitCode).toBeDefined(), { timeout: 5000 });
    expect(process.exitCode).toBe(2);
  });
});
