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

  it("registers env, with one subcommand, check", async () => {
    const program = await createCliProgram();
    const env = program.commands.find((command) => command.name() === "env");

    expect(env?.commands.map((command) => command.name())).toEqual(["check"]);
    expect(env?.commands[0]?.options.map((option) => option.long)).toEqual(["--json", "--config", "--environment", "--tags", "--group", "--module"]);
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

  it("sets exit code 2 for `autometa env` alone, which prints the help of its subcommands", async () => {
    const written: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
      written.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      written.push(String(chunk));
      return true;
    });
    await runCli(["node", "autometa", "env"]);
    expect(process.exitCode).toBe(USAGE_ERROR_EXIT_CODE);
    expect(written.join("")).toContain("check [options] [paths...]");
  });

  it.each(["0", "-2", "1.5", "lots"])("sets exit code 2 for --workers %s, which is not a number of workers or auto", async (value) => {
    const written: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
      written.push(String(chunk));
      return true;
    });
    await runCli(["node", "autometa", "run", "--workers", value]);
    expect(process.exitCode).toBe(USAGE_ERROR_EXIT_CODE);
    expect(written.join("")).toContain('it must be a whole number of workers, 1 or more, or "auto"');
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
