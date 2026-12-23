import { parseArgs } from "node:util";

export const USAGE = `Usage: autometa-report <run.ndjson...> [options]

Builds one self-contained HTML report from a Cucumber Messages run
(autometa run --standalone --format messages:run.ndjson).

Name several files to make one report, and one history point, of a run that was split into shards
(reports/shard-*.ndjson). Each file is one shard's stream; no scenario may be in two of them.

Options:
  -o, --out <file>       Where to write the report (default: the run's name with .html, or
                         report.html beside the first of several)
  -p, --project <file>   A run manifest, or the output of: autometa list --json --groups --modules --features
                         saved to a file, to show groups and modules
      --coverage <file...>
                         One or more <spec>.coverage.json files that autometa coverage openapi wrote. They
                         give the report a Coverage tab. Name the runs first: every file after --coverage,
                         up to the next option, is a coverage file. --coverage can also be repeated.
      --history <file>   A history file (JSON lines, one a run). The report gains a History tab and
                         trends, and the file's runs come before this one. The file is only read,
                         unless --append is given. A file that is not there yet is an empty history.
      --append           Write this run into the history file (a run already in it is replaced, not
                         repeated). Leave it out for a pull request's report: it then compares with the
                         history of main and does not change it.
      --history-limit <n>
                         Keep and show the newest n runs (default: 30)
      --panel <file...>  One or more panel modules (.js, .mjs, .ts, .tsx) that add tabs to the report. They
                         are bundled into the report file. Like --coverage, every file after --panel, up
                         to the next option, is a panel; --panel can also be repeated. Default: the
                         config's reporting.report.panels
      --title <text>     A title shown beside "Autometa Report"
      --accent <name>    indigo, blue, cyan, ink, plum, magenta or orange. Default: the config's
                         reporting.report.accent, else indigo
  -c, --config <file>    The Autometa config to read reporting.report.accent from (default: the one
                         found from the working folder upwards, if any)
  -e, --environment <name>
                         The config's environment (profile)
      --source-url <url> A link template for step and hook locations: {path}, {line}, {commit}
  -h, --help             Show this help
`;

/** What the command line asked for. */
export interface CommandLine {
  readonly help: boolean;
  /** The runs, in the order named. */
  readonly messages: readonly string[];
  readonly out?: string | undefined;
  readonly project?: string | undefined;
  readonly coverage: readonly string[];
  readonly panel: readonly string[];
  readonly history?: string | undefined;
  readonly append: boolean;
  /** As typed: `parseHistoryLimit` reads it. */
  readonly historyLimit?: string | undefined;
  readonly title?: string | undefined;
  readonly accent?: string | undefined;
  readonly config?: string | undefined;
  readonly environment?: string | undefined;
  readonly sourceUrl?: string | undefined;
  /** No run was named: the command prints its usage and exits 2. */
  readonly usageError: boolean;
}

/**
 * `--coverage a.json b.json` takes every word up to the next option, which `parseArgs` does not do. The
 * words become repeated `--coverage=<file>` so it reads them as it reads any repeated option. `--panel`
 * works the same way.
 */
export function spreadCoverage(argv: readonly string[]): string[] {
  const out: string[] = [];
  let collecting: "--coverage" | "--panel" | undefined;
  for (const word of argv) {
    if (word === "--coverage" || word === "--panel") {
      collecting = word;
    } else if (collecting !== undefined && !word.startsWith("-")) {
      out.push(`${collecting}=${word}`);
    } else {
      collecting = undefined;
      out.push(word);
    }
  }
  return out;
}

export function parseCommandLine(argv: readonly string[]): CommandLine {
  const { values, positionals } = parseArgs({
    args: spreadCoverage(argv),
    allowPositionals: true,
    options: {
      out: { type: "string", short: "o" },
      project: { type: "string", short: "p" },
      coverage: { type: "string", multiple: true },
      panel: { type: "string", multiple: true },
      history: { type: "string" },
      append: { type: "boolean" },
      "history-limit": { type: "string" },
      title: { type: "string" },
      accent: { type: "string" },
      config: { type: "string", short: "c" },
      environment: { type: "string", short: "e" },
      "source-url": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  return {
    help: values.help === true,
    messages: positionals,
    out: values.out,
    project: values.project,
    coverage: values.coverage ?? [],
    panel: values.panel ?? [],
    history: values.history,
    append: values.append === true,
    historyLimit: values["history-limit"],
    title: values.title,
    accent: values.accent,
    config: values.config,
    environment: values.environment,
    sourceUrl: values["source-url"],
    usageError: positionals.length === 0,
  };
}
