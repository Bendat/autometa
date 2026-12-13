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

  it("registers env, with one subcommand, check", async () => {
    const program = await createCliProgram();
    const env = program.commands.find((command) => command.name() === "env");

    expect(env?.commands.map((command) => command.name())).toEqual(["check"]);
    expect(env?.commands[0]?.options.map((option) => option.long)).toEqual(["--json", "--config", "--environment", "--tags", "--group", "--module"]);
  });
});
