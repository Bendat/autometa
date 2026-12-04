import { CommanderError } from "commander";
import { describe, expect, it, vi } from "vitest";

import { USAGE_ERROR_EXIT_CODE, createCliProgram } from "./index";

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
