import { parseArgs } from "node:util";

export const USAGE = `Usage: autometa-report <run.ndjson> [options]

Builds one self-contained HTML report from a Cucumber Messages run
(autometa run --standalone --format messages:run.ndjson).

Options:
  -o, --out <file>       Where to write the report (default: the run's name with .html)
  -p, --project <file>   A run manifest, or the output of: autometa list --json --groups --modules --features
                         saved to a file, to show groups and modules
      --coverage <file...>
                         One or more <spec>.coverage.json files that autometa coverage openapi wrote. They
                         give the report a Coverage tab. Name the run first: every file after --coverage,
                         up to the next option, is a coverage file. --coverage can also be repeated.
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
  readonly messages?: string | undefined;
  readonly out?: string | undefined;
  readonly project?: string | undefined;
  readonly coverage: readonly string[];
  readonly title?: string | undefined;
  readonly accent?: string | undefined;
  readonly config?: string | undefined;
  readonly environment?: string | undefined;
  readonly sourceUrl?: string | undefined;
  /** Positional arguments beyond the run, or a missing run: the command prints its usage and exits 2. */
  readonly usageError: boolean;
}

/**
 * `--coverage a.json b.json` takes every word up to the next option, which `parseArgs` does not do. The
 * words become repeated `--coverage=<file>` so it reads them as it reads any repeated option.
 */
export function spreadCoverage(argv: readonly string[]): string[] {
  const out: string[] = [];
  let collecting = false;
  for (const word of argv) {
    if (word === "--coverage") {
      collecting = true;
    } else if (collecting && !word.startsWith("-")) {
      out.push(`--coverage=${word}`);
    } else {
      collecting = false;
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
      title: { type: "string" },
      accent: { type: "string" },
      config: { type: "string", short: "c" },
      environment: { type: "string", short: "e" },
      "source-url": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [messages, ...extra] = positionals;
  return {
    help: values.help === true,
    messages,
    out: values.out,
    project: values.project,
    coverage: values.coverage ?? [],
    title: values.title,
    accent: values.accent,
    config: values.config,
    environment: values.environment,
    sourceUrl: values["source-url"],
    usageError: messages === undefined || extra.length > 0,
  };
}
