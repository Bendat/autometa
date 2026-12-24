/**
 * The commands the guide runs, and the file each one's output is kept in (`outputs/<id>.txt`). A guide block that shows the
 * output of a command says `output=<id>` in its fence, and `scripts/doc-snippets.spec.ts` checks it against the file. The
 * integration test (`outputs.test.ts`) runs each command on this project and compares what it printed with the file, so the
 * guide cannot show output the tool no longer prints.
 */
export interface GuideCommand {
  readonly id: string;
  /** The host's own command, run in place of `autometa`: `args` are its arguments. */
  readonly tool?: "vitest" | "jest" | "playwright";
  /** Keep only the lines that match. A host prints its files in the order they finish, so a page shows its totals. */
  readonly keep?: RegExp;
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
   * Files and folders of the finished project the reader does not have yet when the chapter runs the command (the hooks of
   * chapter 11 add lines to a failure's output), left out of the copy the command runs on.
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

/** The module chapter 12 adds. */
const COUNTER = ["src/features/orders/counter", "src/glue/orders/counter"];

/** What the project does not have yet in chapter 10: the Before hooks' scenarios, the flaky scenario and the counter. */
export const AFTER_GROUPS: readonly string[] = [...COUNTER, "src/features/orders/customers.feature", "src/features/loyalty/waking.feature"];

/** What it does not have either while it has the orders group only. */
export const AFTER_TAKEAWAY: readonly string[] = [...AFTER_GROUPS, "src/features/loyalty", "src/glue/loyalty"];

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
    chapter: 7,
    shown: "pnpm exec autometa run --standalone src/features/published-menu.feature",
    args: ["run", "--standalone", "src/features/published-menu.feature"],
    exitCode: 0,
  },
  {
    id: "run-matching",
    chapter: 9,
    shown: "pnpm exec autometa run --standalone src/features/matching.feature",
    args: ["run", "--standalone", "src/features/matching.feature"],
    exitCode: 0,
  },
  {
    id: "run-five-drinks",
    chapter: 9,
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
    // The message names every step that writes the slot, and chapter 8's reader has no groups.
    without: ["src/steps/hooks.steps.ts", "src/steps/vouchers.steps.ts", "src/glue", "src/features/orders", "src/features/loyalty", "src/features/vouchers.feature"],
    withoutRetries: true,
    chapter: 8,
    shown: "pnpm exec autometa run --standalone src/features/collect-first.feature",
    args: ["run", "--standalone", "src/features/collect-first.feature"],
    exitCode: 1,
    drafts: { "src/features/collect-first.feature": "collect-first.feature" },
  },
  {
    id: "run-tabs",
    chapter: 6,
    shown: "pnpm exec autometa run --standalone src/features/tabs.feature",
    args: ["run", "--standalone", "src/features/tabs.feature"],
    exitCode: 0,
  },
  { id: "list-groups", chapter: 10, without: AFTER_TAKEAWAY, shown: "pnpm exec autometa list --groups --modules", args: ["list", "--groups", "--modules"], exitCode: 0 },
  {
    id: "run-groups",
    chapter: 10,
    without: AFTER_TAKEAWAY,
    shown: "pnpm exec autometa run --standalone -g orders",
    args: ["run", "--standalone", "-g", "orders"],
    exitCode: 0,
  },
  { id: "list-loyalty", chapter: 11, without: AFTER_GROUPS, shown: "pnpm exec autometa list --groups --modules", args: ["list", "--groups", "--modules"], exitCode: 0 },
  {
    id: "run-loyalty",
    chapter: 11,
    without: AFTER_GROUPS,
    shown: "pnpm exec autometa run --standalone -g loyalty",
    args: ["run", "--standalone", "-g", "loyalty"],
    exitCode: 0,
  },
  {
    id: "run-regular-bill",
    chapter: 12,
    withoutRetries: true,
    shown: "pnpm exec autometa run --standalone src/features/orders/regular-bill.feature",
    args: ["run", "--standalone", "src/features/orders/regular-bill.feature"],
    exitCode: 1,
    drafts: { "src/features/orders/regular-bill.feature": "regular-bill.feature" },
  },
  {
    id: "run-tags",
    chapter: 12,
    without: COUNTER,
    shown: 'pnpm exec autometa run --standalone -g orders --tags "@regular"',
    args: ["run", "--standalone", "-g", "orders", "--tags", "@regular"],
    exitCode: 0,
  },
  {
    id: "run-skip",
    chapter: 12,
    shown: "pnpm exec autometa run --standalone src/features/terrace-winter.feature",
    args: ["run", "--standalone", "src/features/terrace-winter.feature"],
    exitCode: 0,
    drafts: { "src/features/terrace-winter.feature": "terrace-winter.feature" },
  },
  {
    id: "run-counter",
    chapter: 13,
    shown: "pnpm exec autometa run --standalone src/features/orders/counter/counter.feature",
    args: ["run", "--standalone", "src/features/orders/counter/counter.feature"],
    exitCode: 0,
  },
  {
    id: "run-wrong-name",
    chapter: 13,
    withoutRetries: true,
    shown: "pnpm exec autometa run --standalone src/features/orders/counter/wrong-name.feature",
    args: ["run", "--standalone", "src/features/orders/counter/wrong-name.feature"],
    exitCode: 1,
    drafts: { "src/features/orders/counter/wrong-name.feature": "wrong-name.feature" },
  },
  { id: "verify", chapter: 14, shown: "pnpm exec autometa verify", args: ["verify"], exitCode: 0 },
  { id: "steps", chapter: 14, shown: "pnpm exec autometa steps", args: ["steps"], exitCode: 0 },
  { id: "env-check", chapter: 14, shown: "pnpm exec autometa env check", args: ["env", "check"], exitCode: 0 },
  {
    id: "verify-out-of-scope",
    chapter: 14,
    shown: "pnpm exec autometa verify",
    args: ["verify"],
    exitCode: 4,
    drafts: { "src/features/orders/phone.feature": "phone.feature" },
  },
  {
    id: "preflight-strict",
    chapter: 14,
    shown: "pnpm exec autometa run --standalone --strict src/features/orders/phone.feature",
    args: ["run", "--standalone", "--strict", "src/features/orders/phone.feature"],
    exitCode: 4,
    drafts: { "src/features/orders/phone.feature": "phone.feature" },
  },
  {
    id: "env-check-no-key",
    chapter: 14,
    shown: "pnpm exec autometa env check",
    args: ["env", "check"],
    exitCode: 7,
    // The reader takes the loyalty key out of .env.
    drafts: { ".env": "no-loyalty-key.env" },
  },
  // Chapter 14: the same suite on the four hosts. The totals are what each one counts.
  {
    id: "run-workers",
    chapter: 16,
    shown: "pnpm exec autometa run --standalone --workers 4",
    args: ["run", "--standalone", "--workers", "4"],
    exitCode: 0,
    keep: /^Environment:/u,
  },
  { id: "host-vitest", chapter: 16, tool: "vitest", shown: "pnpm exec vitest run", args: ["run"], exitCode: 0, keep: /^\s+(?:Test Files|Tests)\s/u },
  { id: "host-jest", chapter: 16, tool: "jest", shown: "pnpm exec jest", args: ["--no-cache"], exitCode: 0, keep: /^(?:Test Suites|Tests):/u },
  {
    id: "host-playwright",
    chapter: 16,
    tool: "playwright",
    shown: "node --import @autometa/playwright-loader/register ./node_modules/@playwright/test/cli.js test",
    args: ["test"],
    exitCode: 0,
    keep: /^Total:/u,
  },
  // Chapter 15: a scenario that passes on a retry, the same one repeated with no retries, and the quarantine.
  {
    id: "run-flaky",
    chapter: 15,
    shown: "pnpm exec autometa run --standalone src/features/loyalty/waking.feature",
    args: ["run", "--standalone", "src/features/loyalty/waking.feature"],
    exitCode: 0,
  },
  {
    id: "run-repeat",
    chapter: 15,
    shown: "pnpm exec autometa run --standalone --retries 0 --repeat 5 src/features/loyalty/waking.feature",
    args: ["run", "--standalone", "--retries", "0", "--repeat", "5", "src/features/loyalty/waking.feature"],
    exitCode: 1,
  },
  {
    id: "run-held",
    chapter: 15,
    shown: "pnpm exec autometa run --standalone src/features/vouchers.feature",
    args: ["run", "--standalone", "src/features/vouchers.feature"],
    exitCode: 0,
  },
  {
    id: "run-stale-entry",
    chapter: 15,
    shown: "pnpm exec autometa run --standalone --strict src/features/ordering.feature",
    args: ["run", "--standalone", "--strict", "src/features/ordering.feature"],
    exitCode: 1,
    drafts: { "autometa.quarantine.json": "stale.quarantine.json" },
  },
  { id: "run-ci-profile", chapter: 17, keep: /^(?:Environment:|quarantined:|\s+◇ Vouchers)/u, shown: "pnpm exec autometa run --standalone -e ci", args: ["run", "--standalone", "-e", "ci"], exitCode: 0 },
  { id: "list-shards", chapter: 17, shown: "pnpm exec autometa list --format github-matrix --shards 2", args: ["list", "--format", "github-matrix", "--shards", "2"], exitCode: 0 },
];

/** Run before the commands that read a run's Messages file. */
export const RUN_MESSAGES: GuideCommand = {
  id: "run-messages",
  chapter: 18,
  keep: /^(?:Environment:|quarantined:|\s+◇ Vouchers)/u,
  shown: "pnpm exec autometa run --standalone --format messages",
  args: ["run", "--standalone", "--format", "messages"],
  exitCode: 0,
};

export const COVERAGE: GuideCommand = {
  id: "coverage",
  chapter: 18,
  shown: "pnpm exec autometa coverage openapi --messages reports/run.ndjson",
  args: ["coverage", "openapi", "--messages", "reports/run.ndjson"],
  exitCode: 0,
};
