#!/usr/bin/env node

import { parseArgs } from "node:util";

import { formatDiagnosticError, isDiagnosticError } from "@autometa/errors";

import { buildReport } from "./build.js";

const USAGE = `Usage: autometa-report <run.ndjson> [options]

Builds one self-contained HTML report from a Cucumber Messages run
(autometa run --standalone --format messages:run.ndjson).

Options:
  -o, --out <file>       Where to write the report (default: the run's name with .html)
  -p, --project <file>   A run manifest, or the output of: autometa list --json --groups --modules --features
                         saved to a file, to show groups and modules
      --title <text>     A title shown beside "Autometa Report"
      --accent <name>    indigo (default), blue, cyan, ink, plum, magenta or orange
      --source-url <url> A link template for step and hook locations: {path}, {line}, {commit}
  -h, --help             Show this help
`;

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: "string", short: "o" },
      project: { type: "string", short: "p" },
      title: { type: "string" },
      accent: { type: "string" },
      "source-url": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [messages, ...extra] = positionals;
  if (values.help || messages === undefined || extra.length > 0) {
    process.stdout.write(USAGE);
    return values.help ? 0 : 2;
  }
  const out = values.out ?? messages.replace(/(\.ndjson)?$/, ".html");
  const result = await buildReport({
    messages,
    out,
    project: values.project,
    config: {
      title: values.title,
      accent: values.accent,
      sourceUrl: values["source-url"],
    },
  });
  const { totals } = result.run;
  process.stdout.write(
    `Wrote ${result.out.replace(/\\/g, "/")} (${Math.round(
      result.bytes / 1024
    )} KB): ${result.run.scenarios.length} scenarios, ${
      totals.passed
    } passed, ${totals.failed} failed.\n`
  );
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (isDiagnosticError(error)) {
      process.stderr.write(`${formatDiagnosticError(error).join("\n")}\n`);
      process.exitCode = error.exitCode ?? 1;
      return;
    }
    process.stderr.write(
      `${
        error instanceof Error ? error.stack ?? error.message : String(error)
      }\n`
    );
    process.exitCode = 1;
  }
);
