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
  /** Environment variables the reader sets in front of the command, as the page shows them. */
  readonly env?: Readonly<Record<string, string>>;
  /**
   * Files of the finished project the reader does not have yet when the chapter runs the command (the hooks of chapter 11 add
   * lines to a failure's output), left out of the copy the command runs on.
   */
  readonly without?: readonly string[];
  /**
   * Run on the project of chapter 2 instead of the finished one: `integration/starter/` holds its config and its root, and
   * the opening feature and its step come from the finished project. The Quick start and chapter 2 show those files.
   */
  readonly starter?: boolean;
  /**
   * The project the reader has before chapter 15 has no retries, so a command on a draft runs with none. (The finished project
   * retries a failed scenario twice, and a failure would print an attempt line for each.)
   */
  readonly withoutRetries?: boolean;
  /**
   * Files the reader adds before the command: the path in the project they are written to, and the file of this folder
   * (`integration/drafts/`) that holds their text. The command then runs on a copy of the project that has them, so the
   * project itself is never changed, and the page can show each draft as a block of a real file.
   */
  readonly drafts?: Readonly<Record<string, string>>;
}

export const COMMANDS: readonly GuideCommand[] = [
  // Quick start and chapter 2: one feature, one step.
  { id: "run-opening", chapter: 2, starter: true, shown: "pnpm exec autometa run --standalone src/features/opening.feature", args: ["run", "--standalone", "src/features/opening.feature"], exitCode: 0 },
  {
    id: "run-undefined",
    starter: true,
    withoutRetries: true,
    chapter: 2,
    shown: "pnpm exec autometa run --standalone src/features/terrace.feature",
    args: ["run", "--standalone", "src/features/terrace.feature"],
    exitCode: 1,
    drafts: { "src/features/terrace.feature": "terrace.feature" },
  },
  // Chapter 1 shows the whole run, and the tree it comes from.
  { id: "run-standalone", chapter: 1, shown: "pnpm exec autometa run --standalone", args: ["run", "--standalone"], exitCode: 0 },
  { id: "run-menu", chapter: 3, shown: "pnpm exec autometa run --standalone src/features/menu.feature", args: ["run", "--standalone", "src/features/menu.feature"], exitCode: 0 },
  {
    id: "run-board",
    without: ["src/steps/hooks.steps.ts"],
    chapter: 4,
    shown: "pnpm exec autometa run --standalone src/features/board.feature src/features/payment.feature",
    args: ["run", "--standalone", "src/features/board.feature", "src/features/payment.feature"],
    exitCode: 0,
  },
  {
    id: "run-environment",
    chapter: 5,
    shown: "pnpm exec autometa run --standalone src/features/environment.feature",
    args: ["run", "--standalone", "src/features/environment.feature"],
    exitCode: 0,
  },
  {
    id: "run-renamed",
    withoutRetries: true,
    chapter: 5,
    shown: 'CAFE_NAME="Maya\'s Corner" pnpm exec autometa run --standalone src/features/renamed.feature',
    args: ["run", "--standalone", "src/features/renamed.feature"],
    exitCode: 0,
    env: { CAFE_NAME: "Maya's Corner" },
    drafts: { "src/features/renamed.feature": "renamed.feature" },
  },
  {
    id: "env-check-ci",
    chapter: 5,
    shown: "pnpm exec autometa env check -e ci src/features/environment.feature",
    args: ["env", "check", "-e", "ci", "src/features/environment.feature"],
    exitCode: 0,
  },
  {
    id: "run-published-menu",
    chapter: 6,
    shown: "pnpm exec autometa run --standalone src/features/published-menu.feature",
    args: ["run", "--standalone", "src/features/published-menu.feature"],
    exitCode: 0,
  },
  {
    id: "run-matching",
    chapter: 7,
    shown: "pnpm exec autometa run --standalone src/features/matching.feature",
    args: ["run", "--standalone", "src/features/matching.feature"],
    exitCode: 0,
  },
  {
    id: "run-five-drinks",
    chapter: 7,
    without: ["src/steps/hooks.steps.ts"],
    withoutRetries: true,
    shown: "pnpm exec autometa run --standalone src/features/five-drinks.feature",
    args: ["run", "--standalone", "src/features/five-drinks.feature"],
    exitCode: 1,
    drafts: { "src/features/five-drinks.feature": "five-drinks.feature" },
  },
  { id: "run-ordering", chapter: 8, shown: "pnpm exec autometa run --standalone src/features/ordering.feature", args: ["run", "--standalone", "src/features/ordering.feature"], exitCode: 0 },
  {
    id: "run-collecting",
    chapter: 8,
    shown: "pnpm exec autometa run --standalone src/features/collecting.feature",
    args: ["run", "--standalone", "src/features/collecting.feature"],
    exitCode: 0,
  },
  {
    id: "run-unset-slot",
    without: ["src/steps/hooks.steps.ts"],
    withoutRetries: true,
    chapter: 8,
    shown: "pnpm exec autometa run --standalone src/features/collect-first.feature",
    args: ["run", "--standalone", "src/features/collect-first.feature"],
    exitCode: 1,
    drafts: { "src/features/collect-first.feature": "collect-first.feature" },
  },
  {
    id: "run-tabs",
    chapter: 9,
    shown: "pnpm exec autometa run --standalone src/features/tabs.feature",
    args: ["run", "--standalone", "src/features/tabs.feature"],
    exitCode: 0,
  },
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
