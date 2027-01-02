# @autometa/report

## 1.1.0

### Minor Changes

- bdffc6a57: Performance mode: the report draws a run's load summary in a new Load tab. The Overview has a line for it, and a run
  with a load and no scenarios of its own opens on it.

  - **Verdict:** a gate line that says what failed without quoting names ("1 of 4 thresholds failed: a step's p95."),
    the failed thresholds as rows, worst first, and the held ones folded to one line. Pressing a failed row shows its
    evidence. The card also names a `stopOnFail` bound or a worker that stopped the load, a worker the grace ended, and
    the iterations abandoned. The full thresholds table is under Run details as "All thresholds".
  - **Over time:** completed iterations a second per group against the planned rate, and the p95 of each bounded
    target against its bound, on one time axis, readable from the keyboard.
  - **Periods:** a card that compares each period with the baseline, failed targets first.
  - **Scenarios and steps:** the Scenarios list opens on _Needs attention_ when anything is flagged, worst first. Rows
    carry at most three chips (`Failed · step p95 1.55 s`, `Errors · 9`) and the p95 against a scenario's own bound.
    Same-named scenarios of two features are two rows, each with its file, and the Features tab's picker narrows the
    list to a group or module.
  - **Where a step's time goes:** the operations with the most time and the time outside requests, the rest folded
    behind `N other requests`. For a slow or failed step, two bars compare its typical iterations with its slowest 5%,
    or with those over its bound, part by part. A request threshold that several steps call says "Called by N steps".
  - **Examples:** a scenario's and an error group's example iterations, each opening as a scenario view with its steps,
    HTTP exchanges and logs. A failed bound's card, and a stopped load's, links to one.
  - **Run details:** whether every iteration recorded its assertions, so latencies include the cost, and whether the
    generator or the command's own process fell behind.
  - Red marks only what failed, amber a flag, and green a pass. Sections with nothing in them are left out, and long
    summaries are clamped to two lines, shown whole on hover or focus.
  - Two streams that each hold a load are refused when combined into one report.

- fb8de5546: A scenario has a Timeline tab beside its steps: a row for each hook and step on one time axis, with a bar for each HTTP
  request a step made, from its start to the end of its response. Three or more requests in a row to one method and path
  fold into a row with a tick for each, which unfolds. A bar is read on hover, or from the keyboard. The tab is there when
  at least two steps or hooks ran, or one made at least two requests, and it shows nothing the Steps tab does not.
- e93b66efb: The Steps tab folds three or more HTTP exchanges in a row to one method and path into one line, as the Timeline does:
  `GET /orders/{id} × 40`, with the slowest call's time, how many ended with an error status or no response, and Show calls
  to unfold them. The line also says how many panel notes are inside it. A log, screenshot or other attachment between two calls keeps them apart.
  A record or a coverage file that names a method or a path
  is now masked once it is parsed, so a secret-shaped value written as a JSON escape is not shown by any view.
- 8709fdad2: A scenario's Timeline marks each assertion on its step's bar, at the time its verdict was reached: passed ones
  quietly, failures and soft failures in the failure colour. Passed assertions that crowd one another are shown as
  one mark with their number; failures are never merged.

### Patch Changes

- 0fa1bc2d5: Trimming trailing slashes from module group roots and ledger paths, and trailing newlines from a report's log
  entries, now takes linear time.
- 2e01bb326: Performance mode: the load-summary record counts the iterations a load abandoned when its grace ran out
  (`abandoned`, 0 normally, and at least that many when a worker was ended). `autometa perf` says how many after its
  summary, and the report's Load tab says so in the load's verdict.
- ef52d3a64: Performance mode: `perf.grace` (a duration, default `"30s"`) says how long a load waits for the iterations still
  running when it is stopped, fails or reaches its end, and for its tear-down. The load-summary record keeps it as
  `graceMs`, and lists the workers the grace ended in `endedWorkers`, each with whether it was ended `during` the load,
  its last figures missing, or its tear-down. A worker the grace ended fails the load: `autometa perf` exits with 1, or 8
  when a threshold failed, and the report's verdict says Failed and names it.
- 4c89a1a36: A load counts an iteration as a late start only when it started more than 50 ms after it was due, the loop delay
  generator health holds healthy. Before, any start more than 1 ms late counted, so ordinary timer jitter was flagged on
  a healthy run: a sample load on loopback showed about 550 late starts of 970 iterations. The terminal summary says
  `N iterations started more than 50 ms late`, and the report's Late starts flag and the load-summary record's `late`
  follow the same rule. A late start's latency still counts from when it was due.
- 8a5cd20f8: In every scenario view, a log entry is titled **Log**, or **Console** for console output, with its level when it is
  not info, in place of its media type, which shows on hover. The Features tab's filter toggles are now `.toggle`,
  so `.chip` means one thing in the report's styles.
- 053d97bdb: A scenario view's hook item says its kind (`hook`, such as `beforeStep`), as its events say it. The report
  reads it, so a `BeforeStep` hook after the first step is shown as a set-up hook, not an `After` one. A view
  without it, written by an earlier version, shows the hook's label as it is.
- Updated dependencies [d6abd7fce]
- Updated dependencies [a927bf181]
- Updated dependencies [2e01bb326]
- Updated dependencies [75a7b0c4e]
- Updated dependencies [ef52d3a64]
- Updated dependencies [4c89a1a36]
- Updated dependencies [75a7b0c4e]
- Updated dependencies [51892816c]
- Updated dependencies [ef52d3a64]
- Updated dependencies [32123723c]
- Updated dependencies [e84a8f2b9]
- Updated dependencies [053d97bdb]
  - @autometa/config@1.2.0
  - @autometa/project@1.1.0
  - @autometa/messages@1.2.0

## 1.0.1

### Patch Changes

- 50b83964d: A step's log and console entries that follow one another now read as one log, not a row for each. A single short line
  is shown beside its name (_Log · the app answered 200_); a longer log is one row, _Log · 3 lines_, closed on a step that
  passed and open on one that did not, with console lines marked. Other attachments keep their place between runs of log.
- Updated dependencies [fcb7a4a7b]
- Updated dependencies [6b275fbba]
  - @autometa/config@1.1.0
  - @autometa/messages@1.1.0
  - @autometa/project@1.0.1

## 1.0.0

### Major Changes

- dc873234c: These packages are new in this release and start at 1.0.0, with the rest of Autometa 1.0, instead of 0.x.

### Minor Changes

- 201ccf8f0: Every `ensure` assertion is now recorded on the step or hook it ran in, and the report lists a step's assertions in order:
  a quiet count on a step that passed, open rows on one that did not. A passing record holds the matcher, label, place and
  expected text, never the value checked beyond the `compared` summary; a failing one holds the redacted diff. The built-in
  HTTP body, attribute and header steps record their assertions without values.

  The built-in HTTP status steps record their check ("status is 201").

  The stack of a failed matcher now starts at the line that called it, without the matcher's own frames;
  `AUTOMETA_STACK=full` keeps them.

- 0a982efbd: Groups and modules can have a display title (D-183). A group written under `modules.groups` takes `title`, and so does a module written as `{ name, title }`. `modules.titles` titles any group or module by its id, discovered ones included: `titles: { "pos-orders": "POS Orders", "pos-orders/receipts": "Receipts" }`. The report, the text of `autometa list` and `autometa steps` show the title. Ids, tags, `-g`, `-m` and history keys keep the name, and a node with no title shows its name as written. A `modules.titles` key that names no group or module is the new config error AM1026.
- 08bc1c0aa: feat(http): record redirect hops and mask by name. The fetch transport now follows redirects itself (at most 10, as fetch does for the method, the body and the credential headers a hop to another origin drops), records each hop on `response.redirects` and in the ledger's record, and shows hops in failed checks, the `capture` attachment and the report ("2 redirects", collapsed). `redirects: "manual"` (on the client, `.redirects("manual")` or one request) returns the 3xx as the response. A chain of more than 10 redirects, or a `Location` that cannot be followed, is `AM4113`.

  `mask` on the HTTP client (and `reporting.mask` in the config) masks headers, query parameters and JSON field paths by name wherever an exchange is recorded: `mask: { headers, query, fields }`, with `*` and `**` in field paths (`**.password`). The signed-URL query parameters (`X-Goog-Signature`, `X-Amz-Signature`, `sig` and the other cloud ones) are masked without being asked. Scopes: the config, then the client, then a rule with `where` (an operationId or `"METHOD /path/{param}"`), then one request's own `mask`; the most specific wins, and `reveal` shows a name a wider scope masks (the config takes none: `AM4115`; the report marks the value "shown by rule"). A declared secret is never revealed. An option that is not valid is `AM4114`.

- 49bd2d10d: Run a scenario many times: `test.repeat` (a whole number, `1` by default; `autometa run --repeat <n>` and the `AUTOMETA_REPEAT` environment variable override it) runs each scenario that many times in one run, one repetition after another inside the host's one test. Each repetition gets a new world, new scenario fixtures and its own `Before` and `After` hooks, retries apply inside each repetition (the attempt starts at `0` in each), and each example row of an outline is repeated by itself. **Every repetition must pass**: the scenario fails when one does not, after all of them ran, and the host's test fails with the first failing repetition's error. A repetition that ends `skipped` or `pending` ends the scenario with that status. `test.timeout` is required above `1`, as it is for retries, and bounds each attempt: without one the config is refused with `AM1022` (exit code 2).

  - `@autometa/executor` exports `resolveRepeat`, `assertRepeatHasTimeout`, `REPEAT_ENV_VAR`, and the one rule that turns repetitions into a verdict, `reduceRepetitions` (with `countRepetitions` and `endsRepeating`).
  - `@autometa/events`: `scenario.started` gains an optional `metadata` with `attempt` and `repeat`; `scenario.started` and `scenario.completed` of a repeated scenario carry `repeat: { index, of }` (`index` is zero-based), and the scenario's last `scenario.completed` has `outcome.repeat: { of, passed, failed, other }`, `outcome.attempts` over every repetition and `outcome.flaky` when it passed and any repetition needed a retry.
  - `@autometa/messages`: a repeated scenario is one `testCase` for each repetition, all with the scenario's `pickleId`. The scenario-outcome record gains an optional `repeat: { index, of }` on every repetition's last attempt, with the counts (`passed`, `failed`, `other`) on the scenario's last. The terminal report says `(5 of 5 passed)` or `(3 of 20 failed)` and shows the block of the first repetition that failed, and `(flaky)` without an attempt number for a repeated scenario that needed a retry.
  - `@autometa/cli`: `autometa run --repeat <n>`; `ScenarioReport` gains `repeat`. A repeated scenario is one scenario in the summary.
  - `@autometa/project`: a `behaviour/repeat` conformance project.
  - `@autometa/report`: a repeated scenario is one scenario with its repetition counts (a _3 of 20 failed_ mark), its status the verdict over its repetitions, its steps those of the first repetition that did not pass, and one point in the history.

- 7f345532a: The report gains a Coverage tab, and its accent becomes a build setting. `buildReport({ coverage: [paths] })` and `autometa-report --coverage <file...>` read the `<spec>.coverage.json` documents `autometa coverage openapi` writes (version 1) and add a Coverage tab: per spec, the operations and declared-status measures, the operation table (method, path, calls, statuses seen against declared), the findings (an undocumented call, an undeclared status, an ambiguous match) with links to the scenarios they name, and the gate result when the document carries one. The report only reads the documents; it counts nothing and evaluates no threshold. With no coverage file there is no Coverage tab. A file that cannot be read or is not a coverage document is the new AM3404, and one of another version is AM3405.

  The accent drop-down is gone from the page, with the choice it remembered. The accent is set when the report is built: `autometa-report --accent <name>`, then `reporting.report.accent` in the project's config (read from `-c`, or the config found from the working folder upwards, under `-e`), then indigo; `buildReport({ accent })` takes the same enum, exported as `ReportAccent` with `REPORT_ACCENTS`. An unknown name given to the command or `buildReport` is the new AM3406. `ReportConfig.accent` is no longer an input of `buildReport`'s `config`: use `accent`.

- a6b44ff9c: feat(report): the Coverage tab shows a large spec by area, ranked by need

  A spec with 20 operations or more is no longer one long list. The tab leads with the figure for the areas the run touched (`37 of the 68 operations in the areas this run touched were called`) and the whole API on a quieter line, with a trend from the history and the change since the last run.

  - **Areas.** Operations are grouped by tag when the spec's tags mean something (three or more tags, most operations tagged, no tag on more than half of them), and by the first two segments of the path otherwise; the column says which (`Area (by tag)`, `Area (by path)`). A spec's `x-tagGroups` name the group of each tag. An operation with several tags is under each and counts once.
  - **Ranked by need.** Touched areas with gaps first, least covered at the top; complete areas in one line; untouched areas folded. A collapsed row gives the count, a bar and the gap in words, with a heat strip on hover; an open row gives the status classes (2xx, 4xx, 5xx) seen against declared, a legend, and each operation with its status chips and the calls it got.
  - **Search and methods.** A search box and one Filter control, and a button for each HTTP method that is both the chart (its share called) and the filter, with reads against writes. A finding's link opens the operation's area.
  - **The trend** reads the history. A history line now keeps, for each coverage document, the operations called in the touched areas over the operations of those areas (`coverage`, optional: a line without it still reads, and there is no trend until two runs have it).
  - **Chips.** A declared status the run did not see is a dashed grey chip named "404 not seen" in its title and label; the words are said once in the legend and not printed on every chip. This applies to a small spec's list too.
  - **Phones.** The page's tab row takes its own line and scrolls inside it, and the rows of the list of a small spec stack and drop the calls and scenarios columns, so nothing makes the page scroll sideways.

  A smaller spec keeps today's list. The coverage document carries the spec's `x-tagGroups` since `@autometa/openapi` now writes them; the report reads a document that has none as before.

- d67875c57: The report gains history and trends. `autometa-report <run.ndjson> --history <file.jsonl> [--append] [--history-limit <n>]`, and `buildReport({ history, append, historyLimit })`, read a history file of one JSON line per run (a `version: 1` field, the run's id and start, its totals and duration, and each scenario's status and duration under a stable key, with the attempts when it ran more than once). With `--append` the run is written into the file (once, however often it is built; the file is cut to the newest `--history-limit` runs, default 30); without it the file is only read, so a pull request's report can be compared with the history of main and leave it unchanged. A file that is not there yet is an empty history.

  With a history the report has a History tab (the runs as columns, and per scenario a strip of its statuses, flips, failures and average time, sortable, with a flaky-only filter), a pass-rate sparkline beside the hero of a mixed run that opens the Trends charts (pass rate; failed scenarios and duration), "new since last run" and "failing for N runs" notes, a history line in the scenario's callout, and a `flaky` mark in the tree and on the scenario (a scenario that flipped between pass and fail twice or more in the history, or passed after a failed attempt). Without a history there is no tab and no chart; with one run the report says so and draws no chart. A history is written only from the redacted run, and names no scenario or step: a scenario is its stable key (a hash of the feature file and the scenario name, and the Examples row's cells), which survives a move within the file and a run in shards; a rename starts a new history.

  A history file that cannot be read, or is not a history, is the new AM3407; one of another version is AM3408; a limit that is not a whole number, or `--append` without `--history`, is AM3409.

  Builds that append to one history file at once take turns (numbered lock files next to it, the highest held by a build that is running holds the lock, each made only with an exclusive create so a late build can never displace the holder; a bounded wait that fails with AM3407 naming the lock; a lock whose process is gone or that is not touched is taken over), and each write goes through a temporary file of its own. The report compares a run with the runs in the history that started before it, with the run itself last, so a newer run in the file never ends a failing streak or hides the run.

- 10c10256c: The report has panels, and group and module pages have tabs. A panel adds a tab at one of four levels (`run`: a tab of the header at `#/x/<id>`; `node`: a group or module page; `feature`; `scenario`). A panel module's default export is `{ apiVersion: 1, register(api) { ... } }`, and `api.registerPanel({ id, level, title, when, badge, render, order })`, `api.registerExchangeNote(note)` (a line under an HTTP exchange), `api.h` and `api.hooks` are what it is handed; the types (`PanelModule`, `PanelApi`, `PanelDefinition`, `PanelContext`, `PanelHooks` and the rest) and `PANEL_API_VERSION` are exported. A module that declares an API version the report does not offer, none, or no `register` is refused with a message that says why (the new AM3411).

  Panel modules are named in the config, `reporting.report.panels` (paths relative to the config's folder, an environment's list replacing the default's), or with `autometa-report --panel <file...>` and `buildReport({ panels })`. Each is bundled with esbuild (a `.ts`, `.tsx`, `.js`, `.mjs` or `.jsx` module with what it imports, for a browser) and embedded in the report, which stays one file that fetches nothing; a module that cannot be built is the new AM3410. `readReportSettings` returns the config's accent and panels (`readReportAccent` still returns the accent), and `readPanels` bundles modules. A panel is given the redacted model. A panel that throws while it draws, a `when` that throws and a note that throws show a quiet card in their own tab and change nothing else. The card is the new AM3412: it names the panel, the module that registered it and what it was drawn for (the run, a group or module, a feature, a scenario), with the message and the stack behind a disclosure.

  The Coverage tab is now a panel registered through the same API, at `#/x/coverage` (`#/coverage` still opens it). A group or module page gets a Coverage tab too: coverage documents do not say which scenario called which operation, so it shows what they do say about the node, the calls its scenarios made that the spec does not describe.

  Group and module pages show the breadcrumb with links to the parents, and the owner when a project file declares one on a node (`owner`, inherited down the tree). The structure still comes from `--project` (`autometa list --json --groups --modules --features`, or a run manifest); the Messages stream does not carry it.

  `@autometa/report` now depends on `esbuild`.

- 019ae8b8c: New package `@autometa/report`: Autometa Report, the default report for a run. `buildReport({ messages, out })` (and the `autometa-report` command) turns the Cucumber Messages file `autometa run --standalone --format messages` writes into one self-contained HTML file with no server and no network: an overview that says whether anything needs attention, the project tree, and every scenario as Gherkin (Background, Rules, outlines with their rows, tables, doc strings, hooks) with the failure, the step definition's location, and the attachments, including the HTTP exchange records. It shows all seven scenario statuses (passed, failed, pending, skipped, inconclusive, judge-error, budget-exceeded); the three that carry no verdict have their own mark and are never drawn as green or as failed. Groups and modules come from an optional project file (the output of `autometa list --json --groups --modules --features`).
- c0fda9e8b: A standalone run records the environment (profile) it used in its Messages stream, as a run-level `application/vnd.autometa.run+json` attachment `{ "version": 1, "environment": "component" }` on `testRunStarted` (`default` when none is named). `@autometa/messages` exports its media type, schema and `runAttachment`, and `startMessagesFormatter` takes `environment`.

  `autometa-report` reads it. Streams of different environments, or one with an environment and one without, are no longer combined as shards of one run (AM3413, naming both files); streams that record none combine as before. A history point records the environment, and appending a run whose environment differs from the latest point's is the warning AM3414 (the run is still appended). `buildReport` returns `warnings`. A history written without the field reads and appends as before.

- 2616ae014: `autometa-report` builds one report, and one history point, from several Messages files, so a suite that ran in shards gets one report: `autometa-report reports/shard-*.ndjson`. `buildReport` and `readReport` take an array of paths too, and the run lists what each file said as `run.shards`. Files that are not one run (a scenario in two of them, a feature file that differs, another repository or revision) are the new AM3413.

### Patch Changes

- 9f818f0b9: A failed assertion's record says `failure.lossy` when a limit on members, depth or size left part of `expected` or
  `actual` out. The report then keeps the error's own comparison, and never draws a diff of two sides that read the same.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 6058caa8e: A hook group's summary keeps a space between its tally and its time, so text readers no longer read
  "1 hook passed2 ms".
- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- 27d0bf1e1: The report draws assertion records under their count, before a step's logs and attachments, and draws a failed
  comparison's diff once, from the record, with object keys in one order. A `Matcher: check` line names the record's
  matcher or is left out, and a row whose record says a value was masked says _values
  masked_, a table check draws its compared cells as a table. The error beside a diff no longer
  prints the `Expected:` and `Received:` lines, and attachments are named in words (_Log_, _Console_, _Text_),
  with the media type on hover. A caught assertion's record
  takes nothing out of a different error.
- 1f789bf4b: fix(report): the Coverage tab leads with the specs the run exercised, adds an index, and drops the duplicate list

  - With several coverage documents the cards are ordered by exchanges in the run (most first, ties by name), so the tab no longer opens on a spec the run never called. A spec with no exchange is named in one quiet line, "Not exercised by this run", and opens on a click. A run that exercised no spec shows every card as before.
  - An index of one line, a link and the headline figure for each spec, sits above the cards when there is more than one.
  - The inline "Never called:" list is gone; the ranked "Not covered yet" list is the one place the gaps are listed. Long paths wrap inside their card and cannot reach the card below.
  - A never-called operation shows no status chips. A declared status that was not seen is outlined and says "not seen", so it cannot read as seen in the dark theme.
  - The header shows the Autometa mark (and the report's favicon) in place of the placeholder.
  - With `--project`, the overview names the groups (or modules) that had a scenario in the run under its headline, three names and a count: "In scope (30): a, b, c +27 more". The header keeps the title as given, cut with a tooltip when it is long.

- 043b3f58a: Two scenarios of one feature with the same name in different Rules no longer share a history: the rule's name joins the history key when another scenario of the feature has the name, which is when a quarantine entry needs `rule`. Every other key is unchanged. For the scenarios in a Rule that did share a name, the old points are given to neither.

  `autometa verify` and the preflight of `autometa run` warn with AM2114 when two scenarios cannot be told apart (the same Rule and name, and no `@id:` tag). It is not an error: `verify` still exits `0`, and `--strict` exits `4`. One `@id:` value on two or more scenarios of the project is an error, AM2115, naming each of them: `verify` exits `4`, `run` prints it and goes on, and `--strict` stops it. A tag on a feature or a rule that has several scenarios counts. An `@id:` with no value is no longer read as an id by the report.

  `@autometa/project/pure` exports `isNamedBy`, `namingRule` and `rowCellsKey`.

- 0d1387be7: The HTML report counts scenarios the tag filter left out as "not selected", apart from skipped, as the terminal does. They
  are no longer in the totals, the tree or the history; one line on the overview counts them and names them when opened.
- fa700ccec: On a phone, tapping a scenario in the Features tab now opens it: the tree and the detail are one
  column, with "Back to features" and the browser's back gesture returning to the tree. The current tab
  of the header is scrolled into view.
- 0067ce874: fix(report): keep the nav and tables readable at phone width

  At 760px and below: the overview's hero stacks (with a history, the pass-rate chart had squeezed the
  headline into a column one letter wide), a "Needs attention" row gives its name the full width with the
  count under it, the "About this run" rows stay one line, and the tree drops tags and the mini bar so
  names are readable. The desktop layout is unchanged.

- 3fb2a9986: A scenario a quarantine entry holds is counted as **Held**, not failed, as the terminal summary counts it: in the
  report's ring, totals, bars, tree, filters, scenario and feature pages, history and the `autometa-report` output line.
  A run whose only failures are held reads as passed. The history file gains the status letter `h`.
- ee88fce32: The report's Autometa line, the stream's `meta` and `autometa --version` name the installed `@autometa/autometa`
  release. The run record carries the CLI's own version as `cli`, and the report shows it beside the release.
- a1be6d843: The Features tab's tag and group or module filters are now searchable lists. Each module is listed under its
  own group, by title, instead of every module appearing under the last group, and every tag is offered
  rather than the first forty.
- 72a00d134: The Coverage tab's status legend now has a "Statuses" title, and each line reads alone: "7 seen", "8 not seen",
  "2 not in the spec".
- Updated dependencies [30858f253]
- Updated dependencies [bf305b87a]
- Updated dependencies [9f818f0b9]
- Updated dependencies [201ccf8f0]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [9088798f6]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [b6538bcf7]
- Updated dependencies [3e86a3ca6]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [640904e0e]
- Updated dependencies [8b7d92250]
- Updated dependencies [38e95ae63]
- Updated dependencies [1c51467a0]
- Updated dependencies [72786509d]
- Updated dependencies [0c0625c9c]
- Updated dependencies [625c7537d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [051d8e0bb]
- Updated dependencies [3e1d421eb]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [faa0ba0ff]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [1dde2163b]
- Updated dependencies [f89d6e706]
- Updated dependencies [feb820939]
- Updated dependencies [dfe3519a1]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [ad763bd5f]
- Updated dependencies [0a982efbd]
- Updated dependencies [a8c9ffff6]
- Updated dependencies [e5c286b09]
- Updated dependencies [51411ed5f]
- Updated dependencies [79111df2d]
- Updated dependencies [3cfb52105]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [a7cb693f1]
- Updated dependencies [194871e06]
- Updated dependencies [1b8169786]
- Updated dependencies [5d31903a6]
- Updated dependencies [62390c4bd]
- Updated dependencies [9bdf2b6b4]
- Updated dependencies [cb678d447]
- Updated dependencies [8be7c3be0]
- Updated dependencies [974cb1bfa]
- Updated dependencies [281bef1cd]
- Updated dependencies [f8d81a086]
- Updated dependencies [e7479cd7a]
- Updated dependencies [e4553c6e4]
- Updated dependencies [317559142]
- Updated dependencies [68e4c4abb]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [d5f63bf24]
- Updated dependencies [4402c7a3b]
- Updated dependencies [4c2efd592]
- Updated dependencies [0d23fe30e]
- Updated dependencies [51eddd9f1]
- Updated dependencies [8044e6ac5]
- Updated dependencies [89b30e4d5]
- Updated dependencies [330a1c929]
- Updated dependencies [4d08e7ad0]
- Updated dependencies [4bfdbb6b4]
- Updated dependencies [fef7596ac]
- Updated dependencies [c6c4ec13c]
- Updated dependencies [da5065e59]
- Updated dependencies [8b7d92250]
- Updated dependencies [18b4eec93]
- Updated dependencies [95641e907]
- Updated dependencies [94cdc144e]
- Updated dependencies [d4e9ca1b2]
- Updated dependencies [a04ea04ed]
- Updated dependencies [5fac76852]
- Updated dependencies [43a46b6b1]
- Updated dependencies [2d2a5b90a]
- Updated dependencies [fbba43388]
- Updated dependencies [4335b204b]
- Updated dependencies [70a150f8d]
- Updated dependencies [348cccd34]
- Updated dependencies [a00c10cb1]
- Updated dependencies [7d5f126a9]
- Updated dependencies [01885b12a]
- Updated dependencies [b728d0f03]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [99bced0c2]
- Updated dependencies [383ee2ebb]
- Updated dependencies [3748eaa44]
- Updated dependencies [3a2d744f7]
- Updated dependencies [31af565a4]
- Updated dependencies [4e4a48eac]
- Updated dependencies [8e66873a4]
- Updated dependencies [358fde4db]
- Updated dependencies [c341ae79b]
- Updated dependencies [7b7a19866]
- Updated dependencies [0a8b76869]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [68db3062d]
- Updated dependencies [459a7f7b8]
- Updated dependencies [0454d5ee0]
- Updated dependencies [49bd2d10d]
- Updated dependencies [043b3f58a]
- Updated dependencies [ee88fce32]
- Updated dependencies [c0fda9e8b]
- Updated dependencies [52ebafc0b]
- Updated dependencies [2421ce209]
- Updated dependencies [523a84ffd]
- Updated dependencies [443b009ac]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [7fceebdc9]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [f2a58eef6]
- Updated dependencies [c99cae97b]
- Updated dependencies [539341a9c]
- Updated dependencies [8584f0baf]
- Updated dependencies [7a3849cc2]
- Updated dependencies [b4c11870f]
- Updated dependencies [6eec473b8]
- Updated dependencies [ae7acb21a]
- Updated dependencies [46ffc2386]
- Updated dependencies [01d1c0d5d]
- Updated dependencies [9e97ffafa]
- Updated dependencies [7fbf2772e]
- Updated dependencies [0c6549453]
- Updated dependencies [f6871287f]
- Updated dependencies [09aae0fa0]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [96e00ad0a]
- Updated dependencies [041df415d]
- Updated dependencies [39896e93e]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/messages@1.0.0
  - @autometa/config@1.0.0
  - @autometa/project@1.0.0
  - @autometa/errors@1.0.0

## 1.0.0-rc.2

### Minor Changes

- 201ccf8f0: Every `ensure` assertion is now recorded on the step or hook it ran in, and the report lists a step's assertions in order:
  a quiet count on a step that passed, open rows on one that did not. A passing record holds the matcher, label, place and
  expected text, never the value checked beyond the `compared` summary; a failing one holds the redacted diff. The built-in
  HTTP body, attribute and header steps record their assertions without values.

  The built-in HTTP status steps record their check ("status is 201").

  The stack of a failed matcher now starts at the line that called it, without the matcher's own frames;
  `AUTOMETA_STACK=full` keeps them.

### Patch Changes

- Updated dependencies [201ccf8f0]
  - @autometa/messages@1.0.0-rc.1

## 1.0.0-rc.1

### Patch Changes

- a1be6d843: The Features tab's tag and group or module filters are now searchable lists. Each module is listed under its
  own group, by title, instead of every module appearing under the last group, and every tag is offered
  rather than the first forty.
- 72a00d134: The Coverage tab's status legend now has a "Statuses" title, and each line reads alone: "7 seen", "8 not seen",
  "2 not in the spec".

## 1.0.0-rc.0

### Major Changes

- dc873234c: These packages are new in this release and start at 1.0.0, with the rest of Autometa 1.0, instead of 0.x.

### Minor Changes

- 0a982efbd: Groups and modules can have a display title (D-183). A group written under `modules.groups` takes `title`, and so does a module written as `{ name, title }`. `modules.titles` titles any group or module by its id, discovered ones included: `titles: { "pos-orders": "POS Orders", "pos-orders/receipts": "Receipts" }`. The report, the text of `autometa list` and `autometa steps` show the title. Ids, tags, `-g`, `-m` and history keys keep the name, and a node with no title shows its name as written. A `modules.titles` key that names no group or module is the new config error AM1026.
- 08bc1c0aa: feat(http): record redirect hops and mask by name. The fetch transport now follows redirects itself (at most 10, as fetch does for the method, the body and the credential headers a hop to another origin drops), records each hop on `response.redirects` and in the ledger's record, and shows hops in failed checks, the `capture` attachment and the report ("2 redirects", collapsed). `redirects: "manual"` (on the client, `.redirects("manual")` or one request) returns the 3xx as the response. A chain of more than 10 redirects, or a `Location` that cannot be followed, is `AM4113`.

  `mask` on the HTTP client (and `reporting.mask` in the config) masks headers, query parameters and JSON field paths by name wherever an exchange is recorded: `mask: { headers, query, fields }`, with `*` and `**` in field paths (`**.password`). The signed-URL query parameters (`X-Goog-Signature`, `X-Amz-Signature`, `sig` and the other cloud ones) are masked without being asked. Scopes: the config, then the client, then a rule with `where` (an operationId or `"METHOD /path/{param}"`), then one request's own `mask`; the most specific wins, and `reveal` shows a name a wider scope masks (the config takes none: `AM4115`; the report marks the value "shown by rule"). A declared secret is never revealed. An option that is not valid is `AM4114`.

- 49bd2d10d: Run a scenario many times: `test.repeat` (a whole number, `1` by default; `autometa run --repeat <n>` and the `AUTOMETA_REPEAT` environment variable override it) runs each scenario that many times in one run, one repetition after another inside the host's one test. Each repetition gets a new world, new scenario fixtures and its own `Before` and `After` hooks, retries apply inside each repetition (the attempt starts at `0` in each), and each example row of an outline is repeated by itself. **Every repetition must pass**: the scenario fails when one does not, after all of them ran, and the host's test fails with the first failing repetition's error. A repetition that ends `skipped` or `pending` ends the scenario with that status. `test.timeout` is required above `1`, as it is for retries, and bounds each attempt: without one the config is refused with `AM1022` (exit code 2).

  - `@autometa/executor` exports `resolveRepeat`, `assertRepeatHasTimeout`, `REPEAT_ENV_VAR`, and the one rule that turns repetitions into a verdict, `reduceRepetitions` (with `countRepetitions` and `endsRepeating`).
  - `@autometa/events`: `scenario.started` gains an optional `metadata` with `attempt` and `repeat`; `scenario.started` and `scenario.completed` of a repeated scenario carry `repeat: { index, of }` (`index` is zero-based), and the scenario's last `scenario.completed` has `outcome.repeat: { of, passed, failed, other }`, `outcome.attempts` over every repetition and `outcome.flaky` when it passed and any repetition needed a retry.
  - `@autometa/messages`: a repeated scenario is one `testCase` for each repetition, all with the scenario's `pickleId`. The scenario-outcome record gains an optional `repeat: { index, of }` on every repetition's last attempt, with the counts (`passed`, `failed`, `other`) on the scenario's last. The terminal report says `(5 of 5 passed)` or `(3 of 20 failed)` and shows the block of the first repetition that failed, and `(flaky)` without an attempt number for a repeated scenario that needed a retry.
  - `@autometa/cli`: `autometa run --repeat <n>`; `ScenarioReport` gains `repeat`. A repeated scenario is one scenario in the summary.
  - `@autometa/project`: a `behaviour/repeat` conformance project.
  - `@autometa/report`: a repeated scenario is one scenario with its repetition counts (a _3 of 20 failed_ mark), its status the verdict over its repetitions, its steps those of the first repetition that did not pass, and one point in the history.

- 7f345532a: The report gains a Coverage tab, and its accent becomes a build setting. `buildReport({ coverage: [paths] })` and `autometa-report --coverage <file...>` read the `<spec>.coverage.json` documents `autometa coverage openapi` writes (version 1) and add a Coverage tab: per spec, the operations and declared-status measures, the operation table (method, path, calls, statuses seen against declared), the findings (an undocumented call, an undeclared status, an ambiguous match) with links to the scenarios they name, and the gate result when the document carries one. The report only reads the documents; it counts nothing and evaluates no threshold. With no coverage file there is no Coverage tab. A file that cannot be read or is not a coverage document is the new AM3404, and one of another version is AM3405.

  The accent drop-down is gone from the page, with the choice it remembered. The accent is set when the report is built: `autometa-report --accent <name>`, then `reporting.report.accent` in the project's config (read from `-c`, or the config found from the working folder upwards, under `-e`), then indigo; `buildReport({ accent })` takes the same enum, exported as `ReportAccent` with `REPORT_ACCENTS`. An unknown name given to the command or `buildReport` is the new AM3406. `ReportConfig.accent` is no longer an input of `buildReport`'s `config`: use `accent`.

- a6b44ff9c: feat(report): the Coverage tab shows a large spec by area, ranked by need

  A spec with 20 operations or more is no longer one long list. The tab leads with the figure for the areas the run touched (`37 of the 68 operations in the areas this run touched were called`) and the whole API on a quieter line, with a trend from the history and the change since the last run.

  - **Areas.** Operations are grouped by tag when the spec's tags mean something (three or more tags, most operations tagged, no tag on more than half of them), and by the first two segments of the path otherwise; the column says which (`Area (by tag)`, `Area (by path)`). A spec's `x-tagGroups` name the group of each tag. An operation with several tags is under each and counts once.
  - **Ranked by need.** Touched areas with gaps first, least covered at the top; complete areas in one line; untouched areas folded. A collapsed row gives the count, a bar and the gap in words, with a heat strip on hover; an open row gives the status classes (2xx, 4xx, 5xx) seen against declared, a legend, and each operation with its status chips and the calls it got.
  - **Search and methods.** A search box and one Filter control, and a button for each HTTP method that is both the chart (its share called) and the filter, with reads against writes. A finding's link opens the operation's area.
  - **The trend** reads the history. A history line now keeps, for each coverage document, the operations called in the touched areas over the operations of those areas (`coverage`, optional: a line without it still reads, and there is no trend until two runs have it).
  - **Chips.** A declared status the run did not see is a dashed grey chip named "404 not seen" in its title and label; the words are said once in the legend and not printed on every chip. This applies to a small spec's list too.
  - **Phones.** The page's tab row takes its own line and scrolls inside it, and the rows of the list of a small spec stack and drop the calls and scenarios columns, so nothing makes the page scroll sideways.

  A smaller spec keeps today's list. The coverage document carries the spec's `x-tagGroups` since `@autometa/openapi` now writes them; the report reads a document that has none as before.

- d67875c57: The report gains history and trends. `autometa-report <run.ndjson> --history <file.jsonl> [--append] [--history-limit <n>]`, and `buildReport({ history, append, historyLimit })`, read a history file of one JSON line per run (a `version: 1` field, the run's id and start, its totals and duration, and each scenario's status and duration under a stable key, with the attempts when it ran more than once). With `--append` the run is written into the file (once, however often it is built; the file is cut to the newest `--history-limit` runs, default 30); without it the file is only read, so a pull request's report can be compared with the history of main and leave it unchanged. A file that is not there yet is an empty history.

  With a history the report has a History tab (the runs as columns, and per scenario a strip of its statuses, flips, failures and average time, sortable, with a flaky-only filter), a pass-rate sparkline beside the hero of a mixed run that opens the Trends charts (pass rate; failed scenarios and duration), "new since last run" and "failing for N runs" notes, a history line in the scenario's callout, and a `flaky` mark in the tree and on the scenario (a scenario that flipped between pass and fail twice or more in the history, or passed after a failed attempt). Without a history there is no tab and no chart; with one run the report says so and draws no chart. A history is written only from the redacted run, and names no scenario or step: a scenario is its stable key (a hash of the feature file and the scenario name, and the Examples row's cells), which survives a move within the file and a run in shards; a rename starts a new history.

  A history file that cannot be read, or is not a history, is the new AM3407; one of another version is AM3408; a limit that is not a whole number, or `--append` without `--history`, is AM3409.

  Builds that append to one history file at once take turns (numbered lock files next to it, the highest held by a build that is running holds the lock, each made only with an exclusive create so a late build can never displace the holder; a bounded wait that fails with AM3407 naming the lock; a lock whose process is gone or that is not touched is taken over), and each write goes through a temporary file of its own. The report compares a run with the runs in the history that started before it, with the run itself last, so a newer run in the file never ends a failing streak or hides the run.

- 10c10256c: The report has panels, and group and module pages have tabs. A panel adds a tab at one of four levels (`run`: a tab of the header at `#/x/<id>`; `node`: a group or module page; `feature`; `scenario`). A panel module's default export is `{ apiVersion: 1, register(api) { ... } }`, and `api.registerPanel({ id, level, title, when, badge, render, order })`, `api.registerExchangeNote(note)` (a line under an HTTP exchange), `api.h` and `api.hooks` are what it is handed; the types (`PanelModule`, `PanelApi`, `PanelDefinition`, `PanelContext`, `PanelHooks` and the rest) and `PANEL_API_VERSION` are exported. A module that declares an API version the report does not offer, none, or no `register` is refused with a message that says why (the new AM3411).

  Panel modules are named in the config, `reporting.report.panels` (paths relative to the config's folder, an environment's list replacing the default's), or with `autometa-report --panel <file...>` and `buildReport({ panels })`. Each is bundled with esbuild (a `.ts`, `.tsx`, `.js`, `.mjs` or `.jsx` module with what it imports, for a browser) and embedded in the report, which stays one file that fetches nothing; a module that cannot be built is the new AM3410. `readReportSettings` returns the config's accent and panels (`readReportAccent` still returns the accent), and `readPanels` bundles modules. A panel is given the redacted model. A panel that throws while it draws, a `when` that throws and a note that throws show a quiet card in their own tab and change nothing else. The card is the new AM3412: it names the panel, the module that registered it and what it was drawn for (the run, a group or module, a feature, a scenario), with the message and the stack behind a disclosure.

  The Coverage tab is now a panel registered through the same API, at `#/x/coverage` (`#/coverage` still opens it). A group or module page gets a Coverage tab too: coverage documents do not say which scenario called which operation, so it shows what they do say about the node, the calls its scenarios made that the spec does not describe.

  Group and module pages show the breadcrumb with links to the parents, and the owner when a project file declares one on a node (`owner`, inherited down the tree). The structure still comes from `--project` (`autometa list --json --groups --modules --features`, or a run manifest); the Messages stream does not carry it.

  `@autometa/report` now depends on `esbuild`.

- 019ae8b8c: New package `@autometa/report`: Autometa Report, the default report for a run. `buildReport({ messages, out })` (and the `autometa-report` command) turns the Cucumber Messages file `autometa run --standalone --format messages` writes into one self-contained HTML file with no server and no network: an overview that says whether anything needs attention, the project tree, and every scenario as Gherkin (Background, Rules, outlines with their rows, tables, doc strings, hooks) with the failure, the step definition's location, and the attachments, including the HTTP exchange records. It shows all seven scenario statuses (passed, failed, pending, skipped, inconclusive, judge-error, budget-exceeded); the three that carry no verdict have their own mark and are never drawn as green or as failed. Groups and modules come from an optional project file (the output of `autometa list --json --groups --modules --features`).
- c0fda9e8b: A standalone run records the environment (profile) it used in its Messages stream, as a run-level `application/vnd.autometa.run+json` attachment `{ "version": 1, "environment": "component" }` on `testRunStarted` (`default` when none is named). `@autometa/messages` exports its media type, schema and `runAttachment`, and `startMessagesFormatter` takes `environment`.

  `autometa-report` reads it. Streams of different environments, or one with an environment and one without, are no longer combined as shards of one run (AM3413, naming both files); streams that record none combine as before. A history point records the environment, and appending a run whose environment differs from the latest point's is the warning AM3414 (the run is still appended). `buildReport` returns `warnings`. A history written without the field reads and appends as before.

- 2616ae014: `autometa-report` builds one report, and one history point, from several Messages files, so a suite that ran in shards gets one report: `autometa-report reports/shard-*.ndjson`. `buildReport` and `readReport` take an array of paths too, and the run lists what each file said as `run.shards`. Files that are not one run (a scenario in two of them, a feature file that differs, another repository or revision) are the new AM3413.

### Patch Changes

- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- 1f789bf4b: fix(report): the Coverage tab leads with the specs the run exercised, adds an index, and drops the duplicate list

  - With several coverage documents the cards are ordered by exchanges in the run (most first, ties by name), so the tab no longer opens on a spec the run never called. A spec with no exchange is named in one quiet line, "Not exercised by this run", and opens on a click. A run that exercised no spec shows every card as before.
  - An index of one line, a link and the headline figure for each spec, sits above the cards when there is more than one.
  - The inline "Never called:" list is gone; the ranked "Not covered yet" list is the one place the gaps are listed. Long paths wrap inside their card and cannot reach the card below.
  - A never-called operation shows no status chips. A declared status that was not seen is outlined and says "not seen", so it cannot read as seen in the dark theme.
  - The header shows the Autometa mark (and the report's favicon) in place of the placeholder.
  - With `--project`, the overview names the groups (or modules) that had a scenario in the run under its headline, three names and a count: "In scope (30): a, b, c +27 more". The header keeps the title as given, cut with a tooltip when it is long.

- 043b3f58a: Two scenarios of one feature with the same name in different Rules no longer share a history: the rule's name joins the history key when another scenario of the feature has the name, which is when a quarantine entry needs `rule`. Every other key is unchanged. For the scenarios in a Rule that did share a name, the old points are given to neither.

  `autometa verify` and the preflight of `autometa run` warn with AM2114 when two scenarios cannot be told apart (the same Rule and name, and no `@id:` tag). It is not an error: `verify` still exits `0`, and `--strict` exits `4`. One `@id:` value on two or more scenarios of the project is an error, AM2115, naming each of them: `verify` exits `4`, `run` prints it and goes on, and `--strict` stops it. A tag on a feature or a rule that has several scenarios counts. An `@id:` with no value is no longer read as an id by the report.

  `@autometa/project/pure` exports `isNamedBy`, `namingRule` and `rowCellsKey`.

- 0d1387be7: The HTML report counts scenarios the tag filter left out as "not selected", apart from skipped, as the terminal does. They
  are no longer in the totals, the tree or the history; one line on the overview counts them and names them when opened.
- fa700ccec: On a phone, tapping a scenario in the Features tab now opens it: the tree and the detail are one
  column, with "Back to features" and the browser's back gesture returning to the tree. The current tab
  of the header is scrolled into view.
- 0067ce874: fix(report): keep the nav and tables readable at phone width

  At 760px and below: the overview's hero stacks (with a history, the pass-rate chart had squeezed the
  headline into a column one letter wide), a "Needs attention" row gives its name the full width with the
  count under it, the "About this run" rows stay one line, and the tree drops tags and the mini bar so
  names are readable. The desktop layout is unchanged.

- 3fb2a9986: A scenario a quarantine entry holds is counted as **Held**, not failed, as the terminal summary counts it: in the
  report's ring, totals, bars, tree, filters, scenario and feature pages, history and the `autometa-report` output line.
  A run whose only failures are held reads as passed. The history file gains the status letter `h`.
- Updated dependencies [30858f253]
- Updated dependencies [bf305b87a]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [9088798f6]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [b6538bcf7]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [640904e0e]
- Updated dependencies [8b7d92250]
- Updated dependencies [38e95ae63]
- Updated dependencies [1c51467a0]
- Updated dependencies [72786509d]
- Updated dependencies [0c0625c9c]
- Updated dependencies [625c7537d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [051d8e0bb]
- Updated dependencies [3e1d421eb]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [faa0ba0ff]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [1dde2163b]
- Updated dependencies [f89d6e706]
- Updated dependencies [feb820939]
- Updated dependencies [dfe3519a1]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [ad763bd5f]
- Updated dependencies [0a982efbd]
- Updated dependencies [a8c9ffff6]
- Updated dependencies [51411ed5f]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [a7cb693f1]
- Updated dependencies [1b8169786]
- Updated dependencies [5d31903a6]
- Updated dependencies [62390c4bd]
- Updated dependencies [cb678d447]
- Updated dependencies [8be7c3be0]
- Updated dependencies [974cb1bfa]
- Updated dependencies [281bef1cd]
- Updated dependencies [f8d81a086]
- Updated dependencies [e7479cd7a]
- Updated dependencies [e4553c6e4]
- Updated dependencies [317559142]
- Updated dependencies [68e4c4abb]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [d5f63bf24]
- Updated dependencies [4402c7a3b]
- Updated dependencies [4c2efd592]
- Updated dependencies [0d23fe30e]
- Updated dependencies [51eddd9f1]
- Updated dependencies [8044e6ac5]
- Updated dependencies [89b30e4d5]
- Updated dependencies [330a1c929]
- Updated dependencies [4d08e7ad0]
- Updated dependencies [4bfdbb6b4]
- Updated dependencies [fef7596ac]
- Updated dependencies [c6c4ec13c]
- Updated dependencies [da5065e59]
- Updated dependencies [8b7d92250]
- Updated dependencies [18b4eec93]
- Updated dependencies [95641e907]
- Updated dependencies [94cdc144e]
- Updated dependencies [d4e9ca1b2]
- Updated dependencies [a04ea04ed]
- Updated dependencies [5fac76852]
- Updated dependencies [43a46b6b1]
- Updated dependencies [2d2a5b90a]
- Updated dependencies [fbba43388]
- Updated dependencies [4335b204b]
- Updated dependencies [70a150f8d]
- Updated dependencies [348cccd34]
- Updated dependencies [a00c10cb1]
- Updated dependencies [7d5f126a9]
- Updated dependencies [01885b12a]
- Updated dependencies [b728d0f03]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [99bced0c2]
- Updated dependencies [383ee2ebb]
- Updated dependencies [3748eaa44]
- Updated dependencies [3a2d744f7]
- Updated dependencies [31af565a4]
- Updated dependencies [4e4a48eac]
- Updated dependencies [8e66873a4]
- Updated dependencies [358fde4db]
- Updated dependencies [7b7a19866]
- Updated dependencies [0a8b76869]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [68db3062d]
- Updated dependencies [459a7f7b8]
- Updated dependencies [0454d5ee0]
- Updated dependencies [49bd2d10d]
- Updated dependencies [043b3f58a]
- Updated dependencies [c0fda9e8b]
- Updated dependencies [52ebafc0b]
- Updated dependencies [2421ce209]
- Updated dependencies [523a84ffd]
- Updated dependencies [443b009ac]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [7fceebdc9]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [f2a58eef6]
- Updated dependencies [c99cae97b]
- Updated dependencies [539341a9c]
- Updated dependencies [8584f0baf]
- Updated dependencies [7a3849cc2]
- Updated dependencies [b4c11870f]
- Updated dependencies [6eec473b8]
- Updated dependencies [ae7acb21a]
- Updated dependencies [46ffc2386]
- Updated dependencies [01d1c0d5d]
- Updated dependencies [9e97ffafa]
- Updated dependencies [7fbf2772e]
- Updated dependencies [f6871287f]
- Updated dependencies [09aae0fa0]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [96e00ad0a]
- Updated dependencies [041df415d]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/messages@1.0.0-rc.0
  - @autometa/config@1.0.0-rc.5
  - @autometa/project@1.0.0-rc.0
  - @autometa/errors@1.0.0-rc.3
