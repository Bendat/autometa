#!/usr/bin/env node

import { CommanderError } from "commander";

import { USAGE_ERROR_EXIT_CODE, createCliProgram } from "./index";

async function main() {
  const program = await createCliProgram();
  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    if (error instanceof CommanderError) {
      // Commander already printed the usage message. Help and version exit 0; an unknown option
      // or a missing argument is a usage error (2).
      process.exitCode = error.exitCode === 0 ? 0 : USAGE_ERROR_EXIT_CODE;
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exitCode = 1;
  }
}

void main();
