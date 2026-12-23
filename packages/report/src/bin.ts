#!/usr/bin/env node

import { dirname, join } from "node:path";

import {
  formatDiagnostic,
  formatDiagnosticError,
  isDiagnosticError,
} from "@autometa/errors";

import { buildReport, checkAccent, parseHistoryLimit } from "./build.js";
import { parseCommandLine, USAGE } from "./command-line.js";
import { readReportSettings, type ReportSettings } from "./config.js";
import { selectedOnly } from "./model/not-selected.js";

async function main(): Promise<number> {
  const line = parseCommandLine(process.argv.slice(2));
  const [first, ...others] = line.messages;
  if (line.help || first === undefined) {
    process.stdout.write(USAGE);
    return line.help ? 0 : 2;
  }
  const out =
    line.out ??
    (others.length === 0
      ? first.replace(/(\.ndjson)?$/, ".html")
      : join(dirname(first), "report.html"));
  // The accent: --accent, then the config's reporting.report.accent, then the report's own default.
  // The panels: --panel, then the config's reporting.report.panels.
  const settings: ReportSettings =
    line.accent !== undefined && line.panel.length > 0
      ? { panels: [] }
      : await readReportSettings({
          config: line.config,
          environment: line.environment,
        });
  const accent =
    line.accent === undefined ? settings.accent : checkAccent(line.accent);
  const panels = line.panel.length > 0 ? line.panel : settings.panels;
  const result = await buildReport({
    messages: line.messages,
    out,
    project: line.project,
    coverage: line.coverage,
    panels,
    history: line.history,
    append: line.append,
    historyLimit:
      line.historyLimit === undefined
        ? undefined
        : parseHistoryLimit(line.historyLimit),
    accent,
    config: {
      title: line.title,
      sourceUrl: line.sourceUrl,
    },
  });
  const { totals, shards } = result.run;
  const notSelected = selectedOnly(result.run).notSelected.length;
  if (shards !== undefined) {
    process.stdout.write(`Combined ${shards.length} runs.\n`);
  }
  process.stdout.write(
    `Wrote ${result.out.replace(/\\/g, "/")} (${Math.round(
      result.bytes / 1024
    )} KB): ${result.run.scenarios.length} scenarios, ${
      totals.passed
    } passed, ${totals.failed} failed${
      totals.held > 0 ? `, ${totals.held} held` : ""
    }${notSelected > 0 ? `, ${notSelected} not selected` : ""}.\n`
  );
  if (result.history !== undefined && line.history !== undefined) {
    const shown = line.history.replace(/\\/g, "/");
    const runs = `${result.history.length} ${
      result.history.length === 1 ? "run" : "runs"
    }`;
    process.stdout.write(
      result.historyWritten === undefined
        ? `History: read ${shown} (not changed), ${runs} with this one.\n`
        : `History: wrote ${shown}, ${runs}.\n`
    );
  }
  for (const warning of result.warnings) {
    process.stderr.write(`${formatDiagnostic(warning)}\n`);
  }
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
