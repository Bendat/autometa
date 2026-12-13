import { CommanderError } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";

import { USAGE_ERROR_EXIT_CODE, createCliProgram, runCli } from "./index";

describe("usage errors", () => {
  it("throws a CommanderError for an unknown option so bin.ts can exit 2", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const program = await createCliProgram();
    const error = await program.parseAsync(["node", "autometa", "run", "--nope"]).then(
      () => undefined,
      (caught: unknown) => caught
    );
    expect(error).toBeInstanceOf(CommanderError);
    expect((error as CommanderError).code).toBe("commander.unknownOption");
    expect(USAGE_ERROR_EXIT_CODE).toBe(2);
    vi.restoreAllMocks();
  });
});

describe("runCli", () => {
  afterEach(() => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  it("sets exit code 2 for an unknown option, the code the bins share", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await runCli(["node", "autometa", "--no-such-option"]);
    expect(process.exitCode).toBe(USAGE_ERROR_EXIT_CODE);
  });

  it("sets exit code 0 for --help and for --version", async () => {
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    await runCli(["node", "autometa", "--help"]);
    expect(process.exitCode).toBe(0);

    process.exitCode = undefined;
    await runCli(["node", "autometa", "--version"]);
    expect(process.exitCode).toBe(0);
  });
});
