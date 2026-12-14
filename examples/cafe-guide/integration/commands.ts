/**
 * The commands the guide runs, and the file each one's output is kept in (`outputs/<id>.txt`). A guide block that shows the
 * output of a command says `output=<id>` in its fence, and `scripts/doc-snippets.spec.ts` checks it against the file. The
 * integration test (`outputs.test.ts`) runs each command on this project and compares what it printed with the file, so the
 * guide cannot show output the tool no longer prints.
 */
export interface GuideCommand {
  readonly id: string;
  /** The chapter that shows it. */
  readonly chapter: number;
  /** What the reader types, as the guide shows it. */
  readonly shown: string;
  /** The arguments after `autometa`. */
  readonly args: readonly string[];
  readonly exitCode: number;
}

export const COMMANDS: readonly GuideCommand[] = [
  { id: "run-standalone", chapter: 2, shown: "pnpm exec autometa run --standalone", args: ["run", "--standalone"], exitCode: 0 },
  { id: "run-tags", chapter: 11, shown: 'pnpm exec autometa run --standalone --tags "@regular"', args: ["run", "--standalone", "--tags", "@regular"], exitCode: 0 },
  { id: "verify", chapter: 13, shown: "pnpm exec autometa verify", args: ["verify"], exitCode: 0 },
  { id: "steps", chapter: 13, shown: "pnpm exec autometa steps", args: ["steps"], exitCode: 0 },
  { id: "env-check", chapter: 13, shown: "pnpm exec autometa env check", args: ["env", "check"], exitCode: 0 },
  { id: "run-ci-profile", chapter: 16, shown: "pnpm exec autometa run --standalone -e ci", args: ["run", "--standalone", "-e", "ci"], exitCode: 0 },
  { id: "list-shards", chapter: 16, shown: "pnpm exec autometa list --format github-matrix --shards 2", args: ["list", "--format", "github-matrix", "--shards", "2"], exitCode: 0 },
];

/** Run before the commands that read a run's Messages file. */
export const RUN_MESSAGES: GuideCommand = {
  id: "run-messages",
  chapter: 17,
  shown: "pnpm exec autometa run --standalone --format messages",
  args: ["run", "--standalone", "--format", "messages"],
  exitCode: 0,
};

export const COVERAGE: GuideCommand = {
  id: "coverage",
  chapter: 17,
  shown: "pnpm exec autometa coverage openapi --messages reports/run.ndjson",
  args: ["coverage", "openapi", "--messages", "reports/run.ndjson"],
  exitCode: 0,
};
