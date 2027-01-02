---
title: "Cucumber Messages (run.ndjson)"
sidebar_label: "Messages and run.ndjson"
description: "The Cucumber Messages stream a run writes to run.ndjson."
slug: /reference/technical/messages
---

# Cucumber Messages (run.ndjson)

Autometa can write a run as a stream of [Cucumber Messages](https://github.com/cucumber/messages): one JSON object per line, in the order things happened. The stream is the canonical record of the run. Reports, JUnit files, test-management posts and failure bundles are all meant to be derived from it, so one run can be converted again later without running the tests twice.

It is a standard Cucumber Messages stream. Any tool that reads Cucumber's `ndjson` (for example Cucumber's own HTML formatter) can read it. What only Autometa knows (what a step did, what an assertion checked) travels as attachments with media types that start with `application/vnd.autometa.`. Other tools ignore those.

## What it looks like

For this feature:

```gherkin title="features/ordering.feature"
Feature: Ordering coffee

  Background:
    Given the coffee bar is open

  Scenario: Order a single espresso
    When I order 1 espresso
    Then the order total is 2.50 EUR
```

a run that fails on the total writes these lines (long ones shortened). Each is a JSON object with one key that names the message:

```text title="reports/run.ndjson"
{"meta":{"protocolVersion":"35.0.0","implementation":{"name":"autometa","version":"1.0.0"},"runtime":{"name":"node.js","version":"22.12.0"},...}}
{"source":{"uri":"features/ordering.feature","data":"Feature: Ordering coffee\n...","mediaType":"text/x.cucumber.gherkin+plain"}}
{"gherkinDocument":{"uri":"features/ordering.feature","feature":{...},"comments":[]}}
{"pickle":{"id":"8","uri":"features/ordering.feature","name":"Order a single espresso","steps":[...],...}}
{"stepDefinition":{"id":"def-order","pattern":{"source":"I order {int} {word}","type":"CUCUMBER_EXPRESSION"},"sourceReference":{"uri":"src/steps/bar.steps.ts","location":{"line":8}}}}
{"testRunStarted":{"id":"10","timestamp":{"seconds":1700000000,"nanos":0}}}
{"attachment":{"mediaType":"application/vnd.autometa.run+json","body":"{\"version\":1,\"environment\":\"default\"}","contentEncoding":"IDENTITY","testRunStartedId":"10","timestamp":{...}}}
{"testCase":{"id":"11","pickleId":"8","testSteps":[{"id":"12","pickleStepId":"5","stepDefinitionIds":["def-open"]},{"id":"13","pickleStepId":"6",...},{"id":"14","pickleStepId":"7",...}],"testRunStartedId":"10"}}
{"testCaseStarted":{"attempt":0,"id":"15","testCaseId":"11","timestamp":{"seconds":1700000000,"nanos":2000000}}}
{"testStepStarted":{"testCaseStartedId":"15","testStepId":"12","timestamp":{...}}}
{"testStepFinished":{"testCaseStartedId":"15","testStepId":"12","testStepResult":{"duration":{"seconds":0,"nanos":3000000},"status":"PASSED"},"timestamp":{...}}}
{"testStepStarted":{"testCaseStartedId":"15","testStepId":"13","timestamp":{...}}}
{"testStepFinished":{"testCaseStartedId":"15","testStepId":"13","testStepResult":{"duration":{"seconds":0,"nanos":8000000},"status":"FAILED","message":"TypeError: The order total is 3.00 EUR, expected 2.50 EUR\n    at orderTotal (src/steps/bar.steps.ts:12:9)","exception":{"type":"TypeError","message":"The order total is 3.00 EUR, expected 2.50 EUR","stackTrace":"..."}},"timestamp":{...}}}
{"testStepStarted":{"testCaseStartedId":"15","testStepId":"14","timestamp":{...}}}
{"testStepFinished":{"testCaseStartedId":"15","testStepId":"14","testStepResult":{"duration":{"seconds":0,"nanos":0},"status":"SKIPPED"},"timestamp":{...}}}
{"testCaseFinished":{"testCaseStartedId":"15","timestamp":{...},"willBeRetried":false}}
{"testRunFinished":{"success":false,"timestamp":{...},"testRunStartedId":"10"}}
```

The steps in the `testCase` are the background step first, then the scenario's steps, exactly as in the pickle. Ids are strings that only mean something inside the file.

A scenario with no steps of its own has a pickle with no steps, **not** the Background's: a Background is added only in front of a scenario that has steps (Gherkin's own compiler does the same). Its `testCase` has no test steps either, and its scenario-outcome attachment is `{ "version": 1, "status": "skipped", "reason": "no-steps" }`, attached to its `testCaseStarted`. A viewer that counts a test case from its steps shows no result for it, so read the attachment to tell a scenario that was skipped from one that passed.

## Writing it with the CLI

Add `--format messages` to a standalone run. A path goes after the colon and is relative to the folder you run from; without one the file is `reports/run.ndjson`. The folder is created, and an existing file is replaced.

```bash
pnpm exec autometa run --standalone --format messages:reports/run.ndjson
pnpm exec autometa run --standalone --tags @smoke --format messages     # reports/run.ndjson
```

The file is written as the run goes: everything up to `testRunStarted` before the first scenario, then each scenario as it finishes, then `testRunFinished`. The test run's exit code does not change. With [`--workers`](./cli.md#workers) above `1` it is written the same way by several processes: see [A run with workers](#a-run-with-workers).

| Situation | What happens |
| --- | --- |
| `--format junit` (anything but `messages`), `messages:` or `messages` twice | The run stops before any scenario with [AM1012](./error-codes.md#am1012) and exit code 2. |
| A native runner (Vitest, Jest, Playwright) runs the tests | Nothing is written; [AM3104](./error-codes.md#am3104) warns and the runner's own result stands. Add `--standalone`. |
| `--dry-run` | No scenario runs, so nothing is written; AM3104 warns. |
| The file cannot be opened | AM3104 warns and the tests run without a messages file. |

A value declared `.secret()` in any env the run read is masked wherever it appears in the file, and so are environment variables whose names contain `SECRET`, `TOKEN`, `PASSWORD`, `PASSWD`, `API_KEY`, `APIKEY`, `PRIVATE_KEY` or `CREDENTIAL`, unless the value looks like a setting rather than a secret (see [Redaction](#redaction)). A step definition is given a source reference only when its file is inside the project.

### A run with workers

`--format messages` works with [`--workers`](./cli.md#workers) above `1`. The stream is the same record, written by several processes: the CLI's own process writes the head of the file and its end, and each worker writes the scenarios it ran.

```bash
pnpm exec autometa run --standalone --workers 4 --format messages:reports/run.ndjson
```

- **The head is the CLI's.** `meta`, every selected feature's `source`, `gherkinDocument` and `pickle`, the step and hook definitions, `testRunStarted` and the [run record](#the-run-record) are written once, by the main process, before any worker runs a scenario. A worker is handed the feature file's pickles as the main process wrote them, so every `testCase` points at a pickle that is in the file, and every worker's messages name the same `testRunStarted`. The `id` of `testRunStarted` is the run's id, 13 lower-case letters and digits (or the value of `AUTOMETA_RUN_ID`), the same value a suite reads as `run.id`, so what a run wrote to a database or a file can be traced to its stream ([Unique test data](../../how-to/steps-and-data/unique-test-data.md#find-what-this-run-wrote)).
- **A scenario is a batch.** A worker maps each scenario it runs and sends it when it finishes; the main process appends it as one write. A scenario's messages (`testCase` to `testCaseFinished`) are never broken by another scenario's, but the order of the scenarios is the order they arrived in, not file order and not the terminal's order.
- **`workerId`.** Every `testCaseStarted`, and every `testRunHookStarted` for a hook a worker ran, carries the worker's number as a string: `"1"` to the number of workers. A scenario written by the CLI's own process (a feature that failed alone, see [A feature that fails before its scenarios run](#a-feature-that-fails-before-its-scenarios-run)) has none, as in a run with one worker. The number says which process ran it. A worker that dies and is replaced is replaced under the same number.
- **A definition is written once.** A hook that is not in the catalogue is written the first time a worker runs it; when two workers each meet it, the file has one `hook` message, and both workers' messages point at it.
- **A run hook is written once.** `BeforeRun` and `AfterRun` run once for the whole run, so each has one `testRunHookStarted` and one `testRunHookFinished`, without a `workerId`, whatever the number of workers. A `BeforeRun` that failed has its error there, ahead of the test cases, and each test case it reached has the one line that names it: `BeforeRun "open the till" of "root" failed, so this scenario did not run.` A run in one process writes the same, so a report built from either stream says the same. (The stack of a run fixture that failed differs in Autometa's own frames, because with workers the command's process builds it.)
- **A hook that runs in each worker is written by each.** A `BeforeAll` or `AfterAll` belongs to the worker process (see [Lifecycle and scopes](../../concepts/lifecycle-and-scopes.md)), so every worker that ran one writes its `testRunHookStarted` and `testRunHookFinished`, each with that worker's `workerId`. The hook itself is one `hook` message.
- **The end is the CLI's.** `testRunFinished` is written once, last. `success` is `false` when a scenario failed, a hook failed, or a worker ended while it had a feature file ([AM3501](./error-codes.md#am3501)); the last two say so in `message`.
- **Time.** Each process stamps its own messages with its own clock. All of them are on one machine, so the stamps compare.

**A worker that died.** The scenarios it finished before it died are in the file as they were. The main process writes the rest, so the file says what the terminal report says ([AM3501](./error-codes.md#am3501)): the scenario it was running is a test case of the worker's `workerId` whose steps are `SKIPPED` (they did not report) and whose last test step is a hook step, `scenario lifecycle`, that is `FAILED` with the worker's failure as its exception (`AM3501: Worker 2 ended while this scenario was running (signal SIGKILL).` and its last output); and each scenario of the file that had not started is a test case of `SKIPPED` steps with the outcome record `{ "status": "skipped", "reason": "worker-ended" }`. A run hook the worker had started and not finished gets its `testRunHookFinished`, `FAILED` with the same failure. `testRunFinished` is `success: false` and names the worker and its file in `message`. Cucumber's readers show the first as failed and the others as skipped, as the Autometa Report does. A scenario is matched to the first pickle of its feature that no test case has used, so the pickles line up with the file even when a scenario's name is not its pickle's (an outline row).

A scenario that was being retried keeps its place. When the worker had finished a failed attempt (its `testCaseFinished` says `willBeRetried: true`) and died during the next one, the file ends that scenario with the attempt it was waiting for: a `testCaseStarted` with `attempt` one higher, `FAILED` with the worker's failure, for the same pickle. If the failed attempt's test case has no step for a failure outside every step, the new attempt is written against a revised `testCase` of the same pickle (the first one's steps and the `scenario lifecycle` hook step), as a later attempt that ran a hook the first did not is. The scenarios after it are skipped as above, each with the pickle that follows, so the retry never takes another scenario's pickle. Cucumber's readers show a retried scenario by its last attempt, so it reads as failed, as the terminal says.

```text title="the end of the file after a worker was killed during the retry of the second scenario"
testCase            "A refund over the limit is refused"   (written by worker 2 after its first attempt)
testCaseStarted     attempt 0, workerId "2"
testStepFinished    PASSED, FAILED
testCaseFinished    willBeRetried true
testCase            "A refund over the limit is refused"   steps: the same, + the hook "scenario lifecycle"
testCaseStarted     attempt 1, workerId "2"
testStepFinished    SKIPPED, SKIPPED, then FAILED: "AM3501: Worker 2 ended while this scenario was running (signal SIGKILL)."
testCaseFinished    willBeRetried false
testCase            "A refund is listed"              steps: 2 pickle steps
...
```

**A repeated scenario.** With `--repeat` each repetition is a test case of its own, all of the scenario's pickle. When the worker had finished a repetition (its outcome record has `repeat: { index, of }` and `index + 1 < of`, and a status other than `skipped` or `pending`) and died during the next, the file ends the scenario with that repetition: a new `testCase` for the same pickle (the steps of the repetition before it, and the `scenario lifecycle` hook step), a `testCaseStarted` with `attempt: 0`, `FAILED` with the worker's failure, and the outcome record `{ "status": "failed", "repeat": { "index": 1, "of": 2 } }`. A repetition that ended `skipped` or `pending` ends the scenario's repetitions, so the worker goes on to the next scenario and a worker that dies there lost that scenario, not another repetition of the one before it. The scenarios after it are skipped on their own pickles, as above.

```text title="the end of the file after a worker was killed in the second scenario of a feature"
testCase            "A refund is recorded"            (written by worker 2 as it finished)
testCaseStarted     workerId "2"
...
testCase            "A refund over the limit is refused"   steps: 2 pickle steps + the hook "scenario lifecycle"
testCaseStarted     workerId "2"
testStepFinished    SKIPPED, SKIPPED, then FAILED: "AM3501: Worker 2 ended while this scenario was running (signal SIGKILL)."
testCaseFinished
testCase            "A refund is listed"              steps: 2 pickle steps
testCaseStarted     workerId "2"
attachment          application/vnd.autometa.scenario-outcome+json  {"status":"skipped","reason":"worker-ended"}
testStepFinished    SKIPPED, SKIPPED
testCaseFinished
testRunFinished     success false
```

This is the same set of messages a run with one worker writes, but for the ids, the `workerId`s and the order. To read it that way, join as the [reader above](#reading-it) does; the worker is one more field on the attempt:

```ts title="scripts/scenarios-by-worker.ts"
import { readFileSync } from "node:fs";
import { parseNdjson } from "@autometa/messages";

const envelopes = parseNdjson(readFileSync("reports/run.ndjson", "utf8"));

const pickles = new Map(envelopes.flatMap((e) => (e.pickle ? [[e.pickle.id, e.pickle] as const] : [])));
const testCases = new Map(envelopes.flatMap((e) => (e.testCase ? [[e.testCase.id, e.testCase] as const] : [])));

const byWorker = new Map<string, string[]>();
for (const { testCaseStarted } of envelopes) {
  if (!testCaseStarted) continue;
  const pickle = pickles.get(testCases.get(testCaseStarted.testCaseId)?.pickleId ?? "");
  const worker = testCaseStarted.workerId ?? "main";
  byWorker.set(worker, [...(byWorker.get(worker) ?? []), `${pickle?.uri}: ${pickle?.name}`]);
}

for (const [worker, scenarios] of [...byWorker].sort()) {
  console.log(`worker ${worker}: ${scenarios.length} scenarios`);
  for (const scenario of scenarios) console.log(`  ${scenario}`);
}
```

```text title="output"
worker 1: 2 scenarios
  features/orders.feature: A flat white is ordered
  features/orders.feature: An order needs a drink
worker 2: 2 scenarios
  features/bills.feature: A bill adds up its orders
  features/tabs.feature: A tab is closed
```

Cucumber's own readers take it as it is. `@cucumber/query` and Cucumber's HTML formatter read the stream of a run with three workers on the café example (72 scenarios, 53 run hooks) with the same results as the stream of a run with one, and so does the [Autometa Report](./report.md). A reader of your own should not rely on the order of scenarios: the only order the file promises is that a message comes after the messages whose ids it uses.

To compare two runs, one with workers and one without, compare what each scenario ran and how each step ended by file and scenario name, and leave the ids, the `workerId`s and the order out:

```bash
jq -c 'select(.testStepFinished) | .testStepFinished.testStepResult.status' reports/serial.ndjson | sort | uniq -c
jq -c 'select(.testStepFinished) | .testStepFinished.testStepResult.status' reports/run.ndjson | sort | uniq -c
```

### Where a source reference points

A step definition's or hook's `sourceReference` names the file of **your** project that registered it, relative to the project root and written with `/` on every platform, and the line the definition starts on. A `stepDefinition` or `hook` message carries it only when that file is inside the project: a step an installed package registered (a library's own step pack, say) has no file of yours to point at, and is written with an empty reference.

A suite-tree project and a builder project are written the same way. Each definition is listed once, under the id the project model gives it. The `stepDefinitionIds` of a test step and the `hookId` of a hook step name these ids, so a reader can follow a step to its definition.

```text
{"stepDefinition":{"id":"b5a3a391f233","pattern":{"source":"the till holds {int} coins","type":"CUCUMBER_EXPRESSION"},"sourceReference":{"uri":"src/suite.ts","location":{"line":8}}}}
{"hook":{"id":"96e03defa00a","sourceReference":{"uri":"src/suite.ts","location":{"line":5}},"type":"BEFORE_TEST_CASE"}}
{"testCase":{"id":"11","pickleId":"8","testSteps":[{"id":"12","hookId":"96e03defa00a"},{"id":"13","pickleStepId":"5","stepDefinitionIds":["b5a3a391f233"]}],"testRunStartedId":"10"}}
```

A suite tree's executor also registers a few hooks of its own. They are listed once each, by name, with an empty `sourceReference` (`{}`, which the Messages schema allows), because they have no file of yours. Their events are written like any hook's, so a cleanup that throws shows as a failed step of its hook.

| `hook.name` | `hook.type` | What it does |
| --- | --- | --- |
| `Autometa: scenario cleanups` | `AFTER_TEST_CASE` | Runs the scenario's cleanups (`cleanup.add`, fixture teardowns) after your `After` hooks. |
| `Autometa: feature store` | `BEFORE_TEST_RUN` | Starts the feature's own store of fixtures, before the feature's first scenario. |
| `Autometa: feature cleanups` | `AFTER_TEST_RUN` | Runs the feature's cleanups and ends its store, after your `AfterFeature` hooks. |
| `Autometa: rule cleanups` | `AFTER_TEST_RUN` | Runs a rule's cleanups (`cleanup.add` in `BeforeRule` or `AfterRule`), after your `AfterRule` hooks. Listed only for a feature that has a rule hook. |

```text
{"hook":{"id":"autometa-executor:afterScenario","name":"Autometa: scenario cleanups","sourceReference":{},"type":"AFTER_TEST_CASE"}}
```

## Reading it

Each line is independent JSON, so `jq` works without any setup. Which scenarios failed?

```bash
jq -r 'select(.testStepFinished.testStepResult.status == "FAILED")
  | .testStepFinished.testStepResult.exception.message' reports/run.ndjson
```

To say which scenario each failure belongs to, join the messages by id. This reader does it in TypeScript with `parseNdjson` from `@autometa/messages`:

```ts title="scripts/failed-scenarios.ts"
import { readFileSync } from "node:fs";
import { parseNdjson } from "@autometa/messages";

const envelopes = parseNdjson(readFileSync("reports/run.ndjson", "utf8"));

const pickles = new Map(envelopes.flatMap((e) => (e.pickle ? [[e.pickle.id, e.pickle] as const] : [])));
const testCases = new Map(envelopes.flatMap((e) => (e.testCase ? [[e.testCase.id, e.testCase] as const] : [])));
const attempts = new Map(
  envelopes.flatMap((e) => (e.testCaseStarted ? [[e.testCaseStarted.id, e.testCaseStarted] as const] : []))
);

for (const { testStepFinished } of envelopes) {
  if (testStepFinished?.testStepResult.status !== "FAILED") continue;
  const attempt = attempts.get(testStepFinished.testCaseStartedId);
  const testCase = attempt && testCases.get(attempt.testCaseId);
  const pickle = testCase && pickles.get(testCase.pickleId);
  if (!attempt || !pickle) continue;
  console.log(`${pickle.uri}: ${pickle.name} (attempt ${attempt.attempt + 1})`);
  console.log(`  ${testStepFinished.testStepResult.exception?.message}`);
}
```

```text title="output"
features/ordering.feature: Order a single espresso (attempt 1)
  The order total is 3.00 EUR, expected 2.50 EUR
```

The chain is always the same: `testStepFinished.testCaseStartedId` leads to `testCaseStarted`, its `testCaseId` to `testCase`, and its `pickleId` to `pickle`, which names the feature file, the scenario and its steps. `testStepFinished.testStepId` leads to one entry in `testCase.testSteps`, which points at a `pickleStepId` (a step in the feature) or a `hookId` (a hook).

## Writing it from code

The CLI does this for you (above). A tool that runs scenarios itself can start the writer directly:

```ts title="scripts/run-with-messages.ts"
import { readFileSync } from "node:fs";
import { registerSecrets } from "@autometa/autometa/env";
import {
  NdjsonFileSink,
  detectMeta,
  startMessagesFormatter,
} from "@autometa/messages";

// The writer masks every secret `@autometa/env` knows. A value declared `.secret()` in an env is known once the env
// is read; register any other value yourself, under the name its mask shows.
registerSecrets({ API_KEY: process.env.API_KEY ?? "" });

const formatter = startMessagesFormatter({
  sink: new NdjsonFileSink("reports/run.ndjson"),
  meta: detectMeta("1.0.0"),
  readSource: (uri) => {
    try {
      return readFileSync(uri, "utf8");
    } catch {
      return undefined;
    }
  },
  features: ["features/ordering.feature"], // loaded first, so the file starts with the sources
  environment: "ci", // optional: written as the run record
});

// ... run the scenarios; the writer listens on the event bus ...

formatter.finish({ success: true }); // writes testRunFinished and closes the file
```

The writer is a listener like any other (see [Events](./events.md)), so a failure while writing prints one `AM3101` warning and the run goes on.

### From code, with workers

A tool that runs scenarios on several processes writes the stream as the CLI does (see [A run with workers](#a-run-with-workers)): one process starts the writer and owns the file, and every other process maps its own scenarios and sends them to it. The writer hands out what a worker needs, and takes what a worker sends:

```ts title="scripts/run-on-workers.ts"
import { readFileSync } from "node:fs";
import { NdjsonFileSink, detectMeta, startMessagesFormatter, startWorkerMessages } from "@autometa/messages";

const read = (uri: string): string => readFileSync(uri, "utf8");

// In the process that owns the file: the head of the stream, written once.
const formatter = startMessagesFormatter({
  sink: new NdjsonFileSink("reports/run.ndjson"),
  meta: detectMeta("1.0.0"),
  readSource: read,
  features: ["features/orders.feature", "features/bills.feature"],
});

// Hand each worker `formatter.workerContext()` once (plain data, so it can cross a channel) and, with each feature file it
// runs, `formatter.featureEnvelopes(uri)`: the source, document and pickles that are already in the file.
const context = formatter.workerContext();
const orders = formatter.featureEnvelopes("features/orders.feature");

// In a worker process: map the scenarios that run here, and send each as it completes.
const worker = startWorkerMessages({
  context,
  workerId: "1",
  send: (envelopes) => formatter.append(envelopes), // a message to the owning process, in a real tool
});
worker.adoptFeature("features/orders.feature", orders);

// ... the worker runs its scenarios; the writer listens on this process's event bus ...

worker.finish(); // sends what is left: a scenario still open, a run hook still open
formatter.finish({ success: true }); // in the owning process, once every worker has ended
```

`append` writes a batch whole, in one write, and leaves out a `hook` or `stepDefinition` the file already has. `startWorkerMessages` never writes the head or `testRunFinished`.

## How events become messages

| Message | Written when | Notes |
| --- | --- | --- |
| `meta` | The run starts | Protocol version, Autometa and Node versions, operating system and CPU. |
| `source`, `gherkinDocument`, `pickle` | The run starts for each feature file given up front, or when the first event of a feature arrives | Parsed from the file with Cucumber's own parser, so ids, locations, tables and doc strings are Cucumber's. If the file cannot be read, a warning that starts with `AM3105` says so and the scenario gets a pickle built from the event, without a source or document. Outline rows that differ only in a data table or doc string are matched to their own Cucumber pickle by that table or doc string. |
| `stepDefinition`, `hook`, `parameterType` | The run starts, from the project's registered definitions; a hook the writer was not told about is written the first time it runs | `hook.type` is `BEFORE_TEST_CASE` or `AFTER_TEST_CASE` for scenario hooks, `BEFORE_TEST_STEP` or `AFTER_TEST_STEP` for step hooks, `BEFORE_TEST_RUN` or `AFTER_TEST_RUN` for feature and rule hooks. |
| `testRunStarted` | After the definitions | One per file. |
| `attachment` (the [run record](#the-run-record)) | Right after `testRunStarted` | Names the environment the run used. Its `testRunStartedId` is the run's. Written when the writer is told the environment, which the CLI always does. |
| `testCase` | When a scenario finishes, before its other messages | One per Cucumber pickle. Lists every test step: before hooks, then for each step its before-step hooks, the step and its after-step hooks, then after hooks. |
| `testCaseStarted` | Right after its `testCase`, with `attempt` (and `workerId` when a worker ran it) | A scenario that is retried writes a new `testCaseStarted` with the next attempt, numbered as the executor numbered it (`attempt` on the scenario's events), and counted from the events when they do not say. If a later attempt runs a hook that no earlier attempt reached, it also writes a revised `testCase` (with a new id) that lists that hook, and the new `testCaseStarted` points at it. |
| `testStepStarted`, `testStepFinished` | For every test step, in order | Steps that never ran are written as `SKIPPED` with a zero duration, so every `testCase` step has a result. |
| `attachment` | Beside the test step it was made in | See [Attachments](#attachments). |
| `testCaseFinished` | After the last test step | `willBeRetried` is `true` for an attempt that failed and was followed by another (`test.retries`), and `false` otherwise. |
| `testRunHookStarted`, `testRunHookFinished` | As a feature or rule hook runs | Written as they happen. With workers, `testRunHookStarted` carries the `workerId` of the worker that ran the hook. |
| `hook` (`BEFORE_TEST_RUN`), `testRunHookStarted`, `attachment`, `testRunHookFinished` | Right after `testRunStarted`, for each feature that failed before its scenarios ran | See [A feature that fails before its scenarios run](#a-feature-that-fails-before-its-scenarios-run). |
| `testRunFinished` | The run ends | `success` is `false` when any scenario failed, or ended `inconclusive`, `judge-error` or `budget-exceeded`. |

A scenario is written when it finishes, all at once. A `testCase` has to list every test step before the case starts, and Autometa only learns which hooks ran as it runs them. A reader that follows the file while the run goes on sees each scenario appear as it completes, not step by step. With workers each scenario is still one write, in the order the workers' scenarios finished.

### Statuses

| Autometa | `testStepResult.status` |
| --- | --- |
| A step or hook passed | `PASSED` |
| A step or hook threw (a failed assertion, a soft-assertion summary, a timeout) | `FAILED`, with `message` (the stack trace when there is one) and `exception` (`type` from the error's name, `message`, `stackTrace`) |
| A step skipped because an earlier step failed or called `Pending(...)`, a step that never ran, any step of a skipped scenario | `SKIPPED` |
| The step that called `Pending(...)`, when the scenario ends pending | `PENDING`, with the reason as `message`. The steps after it stay `SKIPPED`. |
| A failure that belongs to no step or hook: the world would not build, or would not dispose after passing steps | `FAILED` on a last test step that comes from a hook named `scenario lifecycle`, with the error as `message` and `exception`. Every step before it keeps its own status. |
| The step that called `endScenario`, which ends the scenario `inconclusive`, `judge-error` or `budget-exceeded` | `FAILED`, with the signal's message (`inconclusive: the judge abstained`). The steps after it stay `SKIPPED`. Cucumber has no status for these, so the scenario's own status is in the [scenario-outcome record](#autometa-media-types). |
| A step that started and never finished (the run was aborted) | `UNKNOWN` |

`UNDEFINED` and `AMBIGUOUS` are not written yet: a step the runtime could not match shows as `FAILED` with the error the runtime raised. They need steps to be resolved before the run.

A soft-assertion failure fails the step once, at its end. The step's `exception.type` is `EnsureAggregateError` and its message lists every failed assertion, in order:

```text
2 assertions failed

1) toBe [order total]
   Expected: 2.5
   Received: 3

2) toBe [currency]
   Expected: 'EUR'
   Received: 'GBP'
```

### Skipped scenarios

A scenario left out by a tag filter, skipped by `test.skipTag` (`@skip` by default) or in skip mode is written as a test case whose steps are all `SKIPPED`, so a viewer of the file shows both as skipped: the reason tells them apart (`tag-filter` for one that was not selected). Cucumber Messages has no field for why, so the reason is an Autometa scenario-outcome attachment on the test case (see [Autometa media types](#autometa-media-types)). A scenario that skips itself from a step has no such reason.

### A feature that fails before its scenarios run

Some features fail before any scenario of theirs runs. The usual case is a feature that cannot be placed on a node ([AM2108](./error-codes.md#am2108)): its `@scope` tag names a group the config does not declare. That feature has no test case, because nothing ran, so there is no scenario to hang a failure on. The console report still shows it (a failed "scenario" named by the feature file) and the exit code is `1`; `run.ndjson` shows it as a **failed `BEFORE_TEST_RUN` hook**, written right after `testRunStarted`. This run is a project with a root, a `shop` group, and a `features/refunds.feature` that starts with `@scope(returns)`:

```text title="reports/run.ndjson (shortened)"
{"source":{"uri":"features/refunds.feature","data":"@scope(returns)\nFeature: Refunds\n...","mediaType":"text/x.cucumber.gherkin+plain"}}
{"gherkinDocument":{"uri":"features/refunds.feature","feature":{...}}}
{"pickle":{"id":"159036d3-...","uri":"features/refunds.feature","name":"A customer is refunded",...}}
{"hook":{"id":"0a53eb92-...","name":"Feature could not run: features/refunds.feature","sourceReference":{"uri":"features/refunds.feature"},"type":"BEFORE_TEST_RUN"}}
{"testRunStarted":{"id":"ff3e81a8-...","timestamp":{...}}}
{"testRunHookStarted":{"id":"264623b7-...","testRunStartedId":"ff3e81a8-...","hookId":"0a53eb92-...","timestamp":{...}}}
{"attachment":{"body":"{\"version\":1,\"uri\":\"features/refunds.feature\",\"code\":\"AM2108\",\"node\":\"returns\",\"message\":\"AM2108 error: Feature \\\"features/refunds.feature\\\" is placed on \\\"returns\\\" by its @scope tag, but group \\\"returns\\\" is not declared in config.modules.groups.\"}","contentEncoding":"IDENTITY","mediaType":"application/vnd.autometa.feature-failure+json","testRunHookStartedId":"264623b7-...","timestamp":{...}}}
{"testRunHookFinished":{"testRunHookStartedId":"264623b7-...","result":{"duration":{"seconds":0,"nanos":0},"status":"FAILED","message":"ProjectError: AM2108 error: Feature \"features/refunds.feature\" is placed on \"returns\" by its @scope tag, but group \"returns\" is not declared in config.modules.groups.\n    at placeFeature ...","exception":{"type":"ProjectError","message":"AM2108 error: Feature \"features/refunds.feature\" is placed on \"returns\" by its @scope tag, but group \"returns\" is not declared in config.modules.groups.","stackTrace":"..."}},"timestamp":{...}}}
...
{"testRunFinished":{"success":false,"timestamp":{...},"testRunStartedId":"ff3e81a8-..."}}
```

The same project has two features that ran and passed, each with its `testCase`. A feature that cannot be placed because its directory implies a group or module the config does not declare is written the same way, with the same `code`. The failed feature's `source`, `gherkinDocument` and `pickle` are written like any other feature's, so a viewer can show the file, but it has no `testCase`, `testCaseStarted` or `testStepFinished`. `testRunFinished.success` is `false`.

To list the features that failed this way, read the attachment (it carries the code and the node, which the hook's name does not):

```bash
jq -r 'select(.attachment.mediaType == "application/vnd.autometa.feature-failure+json")
  | .attachment.body | fromjson | "\(.code) \(.uri) (node \(.node))"' reports/run.ndjson
# AM2108 features/refunds.feature (node returns)
```

The same in TypeScript, joining the failed hook to its record:

```ts title="scripts/failed-features.ts"
import { readFileSync } from "node:fs";
import { FEATURE_FAILURE_MEDIA_TYPE, parseNdjson, type FeatureFailureRecord } from "@autometa/messages";

const envelopes = parseNdjson(readFileSync("reports/run.ndjson", "utf8"));
const failedHooks = new Set(
  envelopes.flatMap((e) => (e.testRunHookFinished?.result.status === "FAILED" ? [e.testRunHookFinished.testRunHookStartedId] : []))
);

for (const { attachment } of envelopes) {
  if (attachment?.mediaType !== FEATURE_FAILURE_MEDIA_TYPE || !failedHooks.has(attachment.testRunHookStartedId ?? "")) continue;
  const record = JSON.parse(attachment.body) as FeatureFailureRecord;
  console.log(`${record.code} ${record.uri} (node ${record.node})`);
}
```

```text title="output"
AM2108 features/refunds.feature (node returns)
```

#### Why a failed hook, and what each Cucumber tool shows

Cucumber Messages offers four places for a failure that has no scenario. Autometa uses the one that the common viewers already show. This was checked against the released packages (`@cucumber/messages` 35.0.0, the current version; `@cucumber/html-formatter` 25.0.0 with `@cucumber/react-components` 24.5.2 and `@cucumber/query` 16.4.0; `@cucumber/pretty-formatter` 4.3.0, which cucumber-js 13 uses for its `pretty`, `progress` and summary output; `@cucumber/junit-xml-formatter` 0.17.0) by feeding each one the stream above:

| Where the failure could go | HTML report | `pretty` and summary (cucumber-js) | JUnit XML | Allure (`allure-cucumberjs` 3.16.0) |
| --- | --- | --- | --- | --- |
| A failed `BEFORE_TEST_RUN` hook (`testRunHookStarted` and `testRunHookFinished`) | Shown, under the "Hooks" heading, with the exception and stack trace | Shown, as "Failed hooks" with the exception, and counted: `1 hook (1 failed)` | Shown, as a `<testcase>` with a `<failure>` element | Shown, as a global error named "BeforeAll hook" with the message and trace |
| `testRunFinished.exception` | Not shown | Shown, as "Failed test run" | Not shown | Not read |
| A `parseError` envelope for the feature's uri | Not shown | Not shown (cucumber-js logs it, stops, and writes no test run) | Not shown | Not read |
| An attachment with only a `testRunStartedId` | Not shown (only attachments of a test case or a run hook are collected) | Printed as a loose block, tied to nothing | Not shown | Not read |

Allure's adapter is a cucumber-js formatter, so it sees these messages as cucumber-js emits them rather than by reading a file; the table is from reading its source. A `parseError` is meant for a Gherkin file that did not parse, which is a different failure, and no viewer above renders it. So the failed run hook is the only place all of them show. It is also close to what the schema describes: a `BEFORE_TEST_RUN` hook is something that must succeed before any scenario runs, and a feature that cannot be set up has failed that. JUnit's own counts (`tests`, `failures` on the `<testsuite>`) leave a failed run hook out, though its `<testcase>` and `<failure>` are written.

Autometa adds the `feature-failure` attachment to the hook because the hook cannot say what the failure was about in a machine-readable way: the record names the feature, the node it was placed on and the diagnostic code (`AM2506`, for one), so Autometa's own reports and your scripts need not parse a sentence. The Cucumber pretty formatter prints it with the other attachments. Pass `includeAttachments: false` there to hide it.

#### No test case is invented for it

The failed feature has no `testCase`. A test case needs a pickle that ran. The feature's own pickles did not run, and writing test cases for them with invented results would mean choosing what each step "did". The alternatives, and what they cost:

| Choice | Counts in the stream | Cost |
| --- | --- | --- |
| **Failed hook only (what Autometa does)** | Test cases: only the scenarios that ran. The console report counts the failed feature as one failed scenario, so its total is one higher. | The stream never says a scenario ran that did not. The HTML report's headline counts test cases, so it reads "2 / 2 passed" while its "Hooks" section lists the failure. `testRunFinished.success` is `false`. |
| A test case for each of the feature's pickles, with a failed hook step and `SKIPPED` steps (what Cucumber writes when a `Before` hook fails) | The headline shows the failure. The number of failed scenarios is the feature's scenario count, not the one the console shows. | It claims scenarios ran that did not, and it has to decide which of the feature's pickles a tag filter would have selected. |
| One synthetic pickle named for the feature | Matches the console: one failed scenario per failed feature. | It invents a scenario that is not in any Gherkin file, and every reader that joins a pickle to its source finds no match. |

A reader that needs the failed features reads the feature-failure records above, not the test case counts.

When it is not written: `--dry-run` runs no scenario and writes no stream (see the table above), and a native runner writes nothing. A failure that stops the run before any feature is registered (a config that throws, a step file that does not load) has no feature to attach to: it is the CLI's error and exit code.

## Attachments

An attachment is something a step or hook attached with `attach` (see [Events](./events.md#attachment-events)). It becomes an `attachment` message next to the test step it was made in:

```json
{"attachment":{"body":"{\"id\":42,\"status\":\"paid\"}","contentEncoding":"IDENTITY","mediaType":"application/json","fileName":"order","testCaseStartedId":"17","testStepId":"15","timestamp":{...}}}
```

- Text is written as is (`IDENTITY`); binary data is base64 (`BASE64`). Both are [masked](#redaction) first: bytes are searched for a secret as well as text.
- Cucumber Messages has a `fileName` but no display name, so Autometa writes `fileName` when given and otherwise the attachment's `name`.
- An attachment made in a step or hook carries `testStepId`. One made outside both belongs to the test case (`testCaseStartedId` only). One made in a feature or rule hook carries `testRunHookStartedId`.

## Log entries

What a step or hook writes with `log(...)`, and what the standalone runtime captures from `console.log` and its siblings, is written as one `attachment` per entry, beside the test step that wrote it. That is how Cucumber's own `log` is written, so a reader that knows Cucumber's log type shows every entry. The media type is Cucumber's, `text/x.cucumber.log+plain`, and the body is the text. The **level** and the **source** are media-type parameters, written only when they differ from what Cucumber means by a log line (`info`, from the log API):

| Written by | Media type |
| --- | --- |
| `log("placed", 201)`, `log.info(...)` | `text/x.cucumber.log+plain` (byte for byte what `log` wrote before levels) |
| `log.debug(...)` | `text/x.cucumber.log+plain;level=debug` |
| `log.warn("slow")` | `text/x.cucumber.log+plain;level=warn` |
| `console.log(...)`, `console.info(...)` | `text/x.cucumber.log+plain;source=console` |
| `console.warn(...)` | `text/x.cucumber.log+plain;level=warn;source=console` |
| `console.error(...)` | `text/x.cucumber.log+plain;level=error;source=console` |

Values are formatted as the console formats them (`node:util`, no colour, objects to depth 4) and [masked](#redaction) first. `console.debug` is `debug`; `console.log` and `console.info` are `info`.

Nothing else should build or parse that string. `@autometa/events` exports `LOG_MEDIA_TYPE`, `logMediaType({ level, source })` and `readLogEntry({ mediaType, body })`, and `@autometa/messages` re-exports them:

```ts
import { parseNdjson, readLogEntry } from "@autometa/messages";

for (const { attachment } of parseNdjson(text)) {
  const entry = attachment && readLogEntry({ mediaType: attachment.mediaType, body: attachment.body });
  if (entry) {
    console.log(`${entry.level} (${entry.source}): ${entry.text}`);
  }
}
```

`readLogEntry` compares the base type without its parameters, reads the parameters in any order, and reads a `level` or `source` it does not know as `info` and `log`, so an entry written by a newer Autometa still reads. With `jq`:

```bash
jq -c 'select(.attachment) | .attachment
  | select(.mediaType | startswith("text/x.cucumber.log+plain"))
  | { level: ((try (.mediaType | capture("level=(?<v>[a-z]+)")).v) // "info"),
      source: ((try (.mediaType | capture("source=(?<v>[a-z]+)")).v) // "log"),
      text: .body }' autometa-messages.ndjson
```

```text
{"level":"info","source":"log","text":"log() at info"}
{"level":"warn","source":"log","text":"log.warn()"}
{"level":"info","source":"console","text":"console.log"}
{"level":"error","source":"console","text":"console.error"}
```

### What Cucumber's own readers show

The parameters are not in Cucumber's definition of the log type, so a reader may compare the whole string, or the base type only. This was measured, not assumed: a hand-made run with one step and five attachments (the four forms above, and a plain `text/plain` one as the control), given to the readers Cucumber publishes (`@cucumber/html-formatter` 25.0.0, rendered in a browser, and `@cucumber/pretty-formatter` 4.3.0, which is what `cucumber-js` prints its `pretty`, `progress` and `summary` output with).

| Reader | The bare type (`log(...)` at `info`) | A type with parameters |
| --- | --- | --- |
| `@cucumber/html-formatter` | A log line: the `LOG` label and the text, open | A text attachment, collapsed, titled with its media type (`Attached Text (text/x.cucumber.log+plain;level=warn)`). The text is in it, one click away, and nothing is dropped |
| `@cucumber/pretty-formatter` | The text, under the step | The text, under the step: it prints the body of every text attachment whatever its media type, so the level and the source are not shown, and nothing is dropped |

The html formatter compares the whole media type, so only the bare type is a log line there; the others are an ordinary text attachment, readable and complete. The pretty formatter shows all of them as plain lines. Neither reader drops a parametrised entry, which is why the mapping stays as it is: one `attachment` per entry, on Cucumber's type, with the level and the source as parameters. Autometa Report and the terminal read the parameters ([Terminal output](./terminal-output.md#log-entries)).

## Repeated scenarios

A scenario run more than once in one run (`test.repeat`, see [Run a scenario many times](../../how-to/running/repeat-runs.md)) is **one `testCase` for each repetition**, all with the scenario's `pickleId`, each with test steps of its own, so each repetition has its own `testCaseStarted`, its steps and its result. Within a repetition `testCaseStarted.attempt` counts the retries from `0`, and `willBeRetried` is `true` on an attempt that a retry followed, so a retry and a repetition cannot be confused: a repetition is a new test case, a retry is a new attempt of the same one. The [scenario-outcome record](#autometa-media-types) says which repetition each test case is.

```text
pickle  "ring up a sale"                      one
testCase A  -> testCaseStarted attempt 0       repetition 0   PASSED   record { repeat: { index: 0, of: 3 } }
testCase B  -> testCaseStarted attempt 0       repetition 1   FAILED   record { repeat: { index: 1, of: 3 } }
testCase C  -> testCaseStarted attempt 0       repetition 2   PASSED   record { repeat: { index: 2, of: 3, passed: 2, failed: 1, other: 0 } }
```

This was measured, not assumed: a three-repetition run (the second repetition failing at its second step) given to the readers Cucumber publishes (`@cucumber/query` 16.4.0, and `@cucumber/html-formatter` 25.0.0 rendered in a browser).

| Reader | What it shows for three test cases of one pickle |
| --- | --- |
| `@cucumber/query` | All three. `findAllTestCaseStarted()` lists three, each with `attempt: 0`, `findPickleBy` gives the same pickle for each, and `findMostSevereTestStepResultBy` gives `PASSED`, `FAILED`, `PASSED`. Nothing is dropped. A reader that takes the **last** test case of a pickle as its result, which is how a retry is read, sees `PASSED` for this scenario |
| `@cucumber/html-formatter` | The tally counts every test case (`66.6% (2 / 3) passed`, `PASSED 2`, `FAILED 1`) and the feature is marked failed, but the scenario is listed **once**, with the steps of the **first** repetition only. A failing repetition other than the first is in the counts and the red mark, and its steps are not shown |

The mapping stays: one test case for each repetition is what Cucumber's own shape allows, and the alternative (one test case with an attempt for each repetition) would have shown only the last repetition in every reader, so a repetition that failed would vanish from them. A reader that shows each repetition reads the test cases of a pickle, and a reader that wants the scenario's verdict reads the record's counts, or applies the rule that every repetition must pass. [Autometa Report](./report.md) shows a repeated scenario once, with its repetition counts and the steps of the first repetition that failed.

## Autometa media types

Autometa's own records are attachments with these media types. Each record is JSON with a `version`. A reader ignores fields it does not know, and a new version is only needed when a field changes meaning. Each record is defined by the package that writes it, together with its JSON Schema: `@autometa/messages` exports the schemas of the records it owns (`RECORD_SCHEMAS`, and one for each, such as `FEATURE_FAILURE_SCHEMA`), and `@autometa/http` exports the schema of the HTTP exchange.

| Media type | Holds | Written today? |
| --- | --- | --- |
| `application/vnd.autometa.run+json` | The environment (profile) the run used | Yes, by the standalone runtime ([the run record](#the-run-record)) |
| `application/vnd.autometa.scenario-outcome+json` | Why a scenario was skipped or pending, that it ended `inconclusive`, `judge-error` or `budget-exceeded`, that it passed on a retry (flaky), or which repetition of a repeated scenario a test case is; and, when an entry of [`autometa.quarantine.json`](./quarantine.md) matched the scenario, a `quarantine` object | Yes |
| `application/vnd.autometa.feature-failure+json` | Why a feature failed before its scenarios ran: the feature, the diagnostic code and the node | Yes |
| `application/vnd.autometa.load-summary+json` | What a load measured: its `groups` ([one for each](../../how-to/running/scale-a-load-test.md#give-groups-of-scenarios-a-model-each), or one named `default` for a load with `perf.model`; each a `name`, its `model` as run, `startAtMs` and `warmUpMs` as declared, `startMs` and `endMs` as measured, on the load's clock, its `scenarios` as `uri#full name` and its `iterations`; each scenario entry names its `group` and takes its `share` within it), its `periods` when the config declares [periods](../../how-to/running/scale-a-load-test.md#compare-periods) (each a `name`, `fromMs` and `toMs` on the load's clock, `baseline: true` on the one the others are compared with, and, of the iterations due in it, a latency histogram and `errors` per scenario, by `id` as a group lists them, per step `definition` a threshold names and per operation `key` a threshold names), the seed, the environment and its targets, a latency histogram per scenario, step and HTTP operation (each as `offset` and `counts`, from the first bucket that holds a value to the last; `histogram.bucketsPerBar` is how many buckets a chart bar spans), and per step its `parts` (per chart bar, the summed time of each of its `operations` in order, then its other requests, then the time outside requests, as arrays to 0.01 ms) and its `bands` (the exact mean parts of its typical iterations, `p40-p60`, and its slow ones, `past-p95` or `over-bound`; a reader skips a band it does not know). Each scenario, and each step, carries its feature's `uri`: a scenario is its `uri` and its full name together, so two of one name in two features are two entries. A step keeps its eight operations with the most time, and any a threshold names, and folds the rest into `otherOperations`, the error groups, each threshold's outcome (with `stopOnFail: true` on a bound declared with it, on a scenario threshold the `uri` of the feature its name resolved to, and on a bound of `perf.thresholds.periods` its `period`, which `stoppedBy` carries too), its `series` over time (windows of `windowMs` on the load's clock, a second or wider so there are 600 `points` at most, none left out; the width is set before the load starts, from its planned length or, for a load with none, from `limits.duration`, and what runs past the 600th window is in it; each point has `t`, when it opens; `groups`, in the order of the record's `groups`, each an array of counts in the order of the series' `groupFields`: `arrivals` due in the window, `completed` iterations that ended in it, `errors` among those, `dropped` arrivals among those due, and `activeUsers`, the most running an iteration at once; and `p95`, in ms to three significant figures and `null` where nothing ended: `scenarios`, in the order of the record's `scenarios` and absent above 40 of them, and `thresholds`. The series' `thresholdScenarios` has one entry per threshold, in the order of the record's `thresholds`: the index in a point's `p95.scenarios` of the scenario it bounds, whose p95 is the threshold's, or `null`; a point's `p95.thresholds` holds, in order, one entry for each threshold with `null` there (the whole load's p95 for a `run` bound on a time, `null` for a `run` bound on anything else). A record written before it was kept has none), how many `workers` carried the load, `abandoned`, the iterations still running when its [grace](../../how-to/running/run-a-load-test.md#when-a-load-ends-with-iterations-still-running) ran out (`0` normally, and at least that many when a worker was ended during the load), `graceMs`, that grace, and `endedWorkers`, the worker processes the grace ended, whose tear-down did not finish (none normally): each its `worker` number and `during`, `load` when it was ended with iterations still running, so its figures since its last report are lost and its tear-down did not run, or `teardown` when its figures were in and its tear-down did not finish, and `stoppedBy`: the `stopOnFail` bound that stopped it, `{ worker, error }` for a worker that ended early, or `{ limit: "duration", durationMs }` for a load stopped at its duration limit, its `teardownFailures` when anything failed to tear down after the load (each `kind: "fixture"` with its `name` and `scope`, one of `run`, `worker`, `vu` or `feature`, `kind: "hook"` with its `name`, `kind: "worker"` with the number of a `worker` process that ended while it tore down, or `kind: "timeout"` for a tear-down still running when the grace ran out, with its `graceMs` and, when it is known, `during`: the `kind` (`fixture` or `hook`) and `name` of what it was in; then `error`, masked, and `count`, the load's own virtual users for a `vu` fixture and its own worker processes for the rest; `smokePass: true` when the untimed run failed the same way, which `count` leaves out, so it is `0` when only that run failed; identical failures are one entry, five different errors of one fixture or hook are kept and any more share an entry, and the field is absent when every tear-down passed), and its [`exemplars`](#load-exemplars) (`LOAD_SUMMARY_SCHEMA`, `loadSummaryAttachment`). One per load, attached to the test run; a load writes no test case per iteration | Yes, by [`autometa perf`](./cli.md#autometa-perf): at the end of its stream with `--format messages`, alone in the file with `--format json:<path>` |
| `application/vnd.autometa.activity+json` | What a step did: an HTTP call, a database query, a marked block, a browser | Kind `browser` only, by the participants of `@autometa/playwright/ui` ([browser activities](#browser-activities)); the other kinds are reserved |
| `application/vnd.autometa.assertion+json` | What one assertion checked and whether it held | Yes, by `ensure`, on the step or hook (see [what is recorded](../api/assertions.md#what-is-recorded)) |
| `application/vnd.autometa.http-exchange+json` | One HTTP exchange: method, status, timing, attempts, the names of what was sent. Owned by `@autometa/http` | Yes, from a client with `ledgerPlugin()` (see [the exchange ledger](../api/http-client.md#the-exchange-ledger)) |

The words `autometa perf`'s terminal summary and the report's **Load** tab use for a load's groups and periods are not an API: they may change in any release. To read a load, read its load-summary record (the row above).

### Load exemplars

A load keeps a few iterations in full: per scenario, the three slowest, the first three failures of each error group and one typical iteration (the closest to the scenario's p50). They are in the load-summary record's `exemplars` ([how they are chosen](./report.md#read-an-example-iteration)). Each entry is:

| Field | What it holds |
| --- | --- |
| `scenario`, `uri` | The scenario, as `scenarios[]` names it. |
| `kind` | `slowest`, `failed` or `typical`: why it was kept. One that is slow and failed is `slowest`, and has its `errorGroup`. |
| `errorGroup` | The key of `errors` it is counted under. Present when it failed. |
| `group`, `worker`, `vu` | The load group, the process that ran it (from 1) and its virtual user. |
| `intendedMs`, `startMs` | When it was due and when it started, in ms on the load's clock. |
| `latencyMs`, `serviceMs` | From when it was due, and from when it started, to its end. |
| `outcome` | `failed`, or the status the executor concluded. |
| `view` | Its steps, hooks, logs and attachments as a [scenario view](./events.md#one-result-per-scenario-createscenarioviews) (`version: 1`), with each text attachment's `body`, so an HTTP exchange can be shown. `body` is masked text only, never a binary body, and at most 8,192 characters of one attachment and 32,768 of all of a view's (a longer JSON body is left out, and other text is cut). |

Every string in an entry is masked (see [Redaction](#redaction)) in the process that ran the iteration, before it is stored, sent from a worker or written. So that a load's record stays small, a view keeps at most 100 log entries, of 2,000 characters each and 16,384 in all; an error message of 4,000 characters and 30 stack frames; and the attachment bodies above. A load keeps 300 exemplars at most, and 2 MB of them. While it runs, each process holds 4 MB of candidates at most, giving up the lowest ranked first. Nothing else a load's iterations log or write to the console is kept.

### The run record

Cucumber's `meta` has no place for the environment (profile) a run used, so `autometa run --standalone` writes it as an attachment of the test run, right after `testRunStarted`:

```json
{ "version": 1, "environment": "component", "cli": "1.0.0" }
```

The name is the one the CLI resolved: `-e`, `AUTOMETA_ENVIRONMENT` or the config's selector, else `default` (see [Environments (profiles)](./cli.md#environments-profiles)). `meta.implementation` names the release, the `@autometa/autometa` installed for the project, and `cli` is the version of `@autometa/cli` that wrote the stream; the two can differ. A project that installs the CLI without the umbrella package has the CLI's version in `meta` and no `cli`. The attachment has the run's `testRunStartedId` and no test case. [Autometa Report](./report.md#shards-and-environments) reads it: it refuses to combine streams of different environments, and records the environment in each history point.

```bash
pnpm exec autometa run --standalone -e component --format messages:reports/component.ndjson
jq -r 'select(.attachment.mediaType == "application/vnd.autometa.run+json") | .attachment.body | fromjson | .environment' reports/component.ndjson   # component
```

"Reserved" means the record shape is fixed and documented here so that adding the producer later does not change the stream's format. Nothing writes the reserved ones yet (of the activity record, only kind `browser` is written); code that wants to can use the helpers:

```ts title="src/steps/orders.steps.ts"
import { attach } from "@autometa/autometa/executor";
import { activityAttachment, type ActivityRecord } from "@autometa/messages";

const record: ActivityRecord = {
  version: 1,
  id: "orders-query-1",
  kind: "db",
  name: "orders.findByStatus",
  startedAt: Date.now(),
  durationMs: 12,
  status: "passed",
  summary: { rows: 3 }, // a summary, never the rows
};

const { body, mediaType } = activityAttachment(record);
await attach(body, mediaType);
```

**Scenario outcome** (`version` 1):

```json
{ "version": 1, "status": "skipped", "reason": "tag-filter" }
```

`status` is one of Autometa's seven statuses: the record is written for `skipped`, `pending`, `inconclusive`, `judge-error` and `budget-exceeded`, and for a scenario that passed on a retry (`passed`, with the next two fields). For `skipped`, `reason` is `tag-filter`, `skip-tag`, `skip-mode`, `no-steps` (the scenario has no steps of its own) or `worker-ended` (the worker that had its file ended first, see [A run with workers](#a-run-with-workers)). The list of reasons can grow: a reader treats a reason it does not know as a reason, and the media type stays version 1. For `pending` it is the reason given to `Pending(...)`, when there was one. For the last three it is the reason given to `endScenario` (see [Statuses and outcomes](./statuses.md)): Cucumber Messages has no status for them, so the step that ended the scenario is `FAILED` and this record says which of the three it was. A reader treats a `status` it does not know as not passed.

```json
{ "version": 1, "status": "inconclusive", "reason": "the judge abstained" }
```

`attempts` and `flaky` are optional fields of the same record. A scenario that failed and then passed on a retry (see [A scenario that fails now and then](../../how-to/running/flaky-scenarios.md)) has a record on the `testCaseStarted` of the attempt that passed: `status` is `passed`, `attempts` is how many attempts it took, and `flaky` is `true`. The attempts before it are `FAILED` test cases with `willBeRetried: true` and no record. A scenario whose attempts all fail has no record: the stream already says it failed. A `passed` record is how a reader tells a flaky pass from a plain one without counting attempts.

```json
{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }
```

`repeat` is the optional field of a repeated scenario (see [Repeated scenarios](#repeated-scenarios)): `{ "index": 1, "of": 3 }`, with the zero-based number of the repetition this test case is and how many were planned. It is written on the last attempt of **every** repetition, passed or not, and `status` is that repetition's own. The scenario's last repetition also has the counts, `passed`, `failed` and `other`, over the repetitions that ran:

```json
{ "version": 1, "status": "passed", "repeat": { "index": 2, "of": 3, "passed": 2, "failed": 1, "other": 0 } }
```

A reader reads the scenario's verdict from the counts with the rule that every repetition must pass: `failed` above `0` is a failed scenario, `other` above `0` with no failures is a scenario that did not pass, and otherwise it passed. A repetition that needed a retry says so as a flaky scenario does: `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true, "repeat": { "index": 0, "of": 3 } }`.

**Feature failure** (`version` 1): `uri` (the feature file, relative to the project root, with forward slashes), `message`, and optionally `code` (such as `AM2108`) and `node` (the node the feature was placed on: `root`, `api`, `api/billing`). It is attached to the failed test-run hook that reports the feature (see [A feature that fails before its scenarios run](#a-feature-that-fails-before-its-scenarios-run)), so its attachment has a `testRunHookStartedId` and no `testCaseStartedId`.

```json
{
  "version": 1,
  "uri": "features/refunds.feature",
  "code": "AM2108",
  "node": "returns",
  "message": "AM2108 error: Feature \"features/refunds.feature\" is placed on \"returns\" by its @scope tag, but group \"returns\" is not declared in config.modules.groups."
}
```

**Activity** (`version` 1): `id`, `kind` (`http`, `db`, `queue`, `browser`, `custom`), `name`, `startedAt` (milliseconds since the epoch), `durationMs`, `status` (`passed` or `failed`), and optionally `parentId`, `attempts`, `summary` (a small object) and `error` (`type` and `message`).

#### Browser activities

The participants of `@autometa/playwright/ui` ([Write scenarios with several users](../../how-to/ui/write-scenarios-with-several-users.md)) write activity records of kind `browser`, on the step that is running, with every declared secret masked. What each one is goes in `summary`, which the v1 schema leaves open, so the records need no new version; `summary.verb` says which one it is:

| `summary.verb` | Written when | `name` | `summary` |
| --- | --- | --- | --- |
| `join` | A participant's browser context opens (the first step that names them), or the default participant is first used | `Johnny › join as customer` | `participant`, `role`, `context` (`own`, or `playwright` for the default participant, which is Playwright's own page), and where known `browser` (`chromium`, `firefox`, `webkit`), `device` (a Playwright device name) and `signIn` (`action` or `file`) |
| `sign in` | A role's saved sign-in action runs: once per worker per role | `customer › sign in` | `role`, `behaviour` (the action's name, never its arguments), and `device` where the role has one. A failed one has `status: "failed"` and `error` |

```json
{ "version": 1, "id": "browser-5b0f…", "kind": "browser", "name": "Sara › join as barista", "startedAt": 1767225600123, "durationMs": 212,
  "status": "passed", "summary": { "participant": "Sara", "role": "barista", "verb": "join", "browser": "chromium", "device": "iPad (gen 7) landscape", "context": "own" } }
```

**Assertion** (`version` 1): `matcher`, `mode` (`hard`, `soft` or `polled`), `passed`, and optionally `label`, `source` (`file:line`), `expected` (a short text a passing row can read as a sentence), `activityId` (the activity the asserted value came from), `attempts`, `delegate` (`playwright`, when the check was handed to Playwright's `expect`), `folded` (`{ checked, failed }` when a repeat was folded into one record, with `total` and `failures`), `compared` (`{ actual, truncated }` for a value, `{ columns, rows, cells, truncated }` for a table, `rows` being its row count and `cells` the compared rows as text, cut to the columns), `lastFailure` (of a poll that passed after failing; it holds no value an attempt received), `withheld` (the record holds no values), `masked` (a mask rule or a declared secret masked something in a value it holds), `omitted` (`{ passed, failed }` on the one row that stands for the rows past the limit) and, on a failure only, `failure` (`message`, `expected`, `actual`, and `lossy` when a limit on members, depth or size left part of `expected` or `actual` out). A passing record carries the actual value only inside `compared`.

**HTTP exchange** (`version` 1, owned by `@autometa/http`): `method`, `durationMs`, `attempts` and `params` (`query` and `header`, each a sorted list of names, never values), and optionally `template` (the path template, such as `/v1/orders/{id}`), `match` (`undocumented` until specs attach), `status`, `step` (`id`, `keyword`, `text`), `error` (`type`), and `fields` and `fieldsTruncated` (the field shape of a JSON response body: `path:type` entries, never values). It holds no header or body value, so it is safe to keep. It names no scenario: the attachment already links to its test step, test case and pickle (`testStepId`, `testCaseStartedId`), and that is the join to use. Its JSON Schema is `HTTP_EXCHANGE_SCHEMA` in `@autometa/http` (for readers: it accepts unknown fields), and `HTTP_EXCHANGE_STRICT_SCHEMA` refuses them (for the writer's own tests).

```json
{
  "version": 1,
  "method": "POST",
  "template": "/v1/orders/{id}/items",
  "match": "undocumented",
  "status": 201,
  "durationMs": 184,
  "attempts": 1,
  "params": { "query": ["dryRun"], "header": ["authorization", "content-type"] },
  "step": { "id": "step-1", "keyword": "When", "text": "I add an espresso to the order" },
  "fields": ["data:object", "data.id:string"]
}
```

## Testing a record you own

The package that writes a record also tests it against the schema it publishes (every record's owner defines its shape in its own package). `@autometa/messages/testing` is a test-only entry that does the checking and reads records back out of a stream. It needs `ajv` (an optional peer dependency), and the main entry never imports it.

```ts title="src/__test__/exchange.test.ts"
import { readFileSync } from "node:fs";

import { HTTP_EXCHANGE_MEDIA_TYPE, HTTP_EXCHANGE_SCHEMA } from "@autometa/autometa";
import { assertValidRecord, recordsOf, validateRecord } from "@autometa/messages/testing";

// One record: an empty list means it matches.
validateRecord(HTTP_EXCHANGE_SCHEMA, { version: 2, method: "GET" });
// [
//   "/version: must be equal to constant",
//   "(record): must have required property 'durationMs' (durationMs)",
//   ...
// ]

// The same check as an assertion: it throws with every problem and the record.
assertValidRecord(HTTP_EXCHANGE_SCHEMA, record);

// Every record of one media type in a stream (the parsed `run.ndjson` lines), in order, with the
// test step each was attached to.
const lines = readFileSync("reports/run.ndjson", "utf8").trim().split("\n").map((line) => JSON.parse(line));
for (const { record, testStepId } of recordsOf(lines, HTTP_EXCHANGE_MEDIA_TYPE)) {
  assertValidRecord(HTTP_EXCHANGE_SCHEMA, record);
}
```

The schema is compiled in strict mode, so a typo in a schema (an unknown keyword) fails the test instead of letting every record through. Fields a schema does not list are fine, as they are for a reader.

## Redaction

Everything the writer writes goes through one redactor, the one in `@autometa/env`: attachment bodies and names, error messages and stack traces, the run's message and the feature source. A secret typed into a feature file is masked in the source, the Gherkin document and the pickle alike, and the reason of a pending scenario is masked in the outcome attachment as well as in the step's message. The redactor holds every value declared `.secret()` in an env the run has read, and the values added by name (below). It replaces each one, as written, trimmed, JSON-escaped, URL-encoded and in base64, with a mask that names the key and never the value: `‹CAFE_TOKEN›`. It is the mask `log`, errors and the HTTP capture use, so a report shows one style. A value shorter than six characters is left alone, and a key declared `.secret()` with such a value is named in a startup warning ([AM2530](./error-codes.md#am2530); the warning never shows the value). Longer values are replaced first. **Masking is always on**: it does not depend on `--format`, so the console, the run's errors and the HTTP capture are masked whether or not a stream is written.

**Errors.** An error is masked on the way out of a step, a hook or a cleanup, and it is one rule for all of them: the error keeps its class, its `name` and its `code` (`instanceof EnsureError` still works and `AM5001` is still `AM5001`), and every text it holds is masked, in the console, in the Messages stream and in what a runner's reporter receives. That covers:

- an assertion's failure: its `message` and `stack`, the `actual` and `expected` values (copied with the secret masked, so a value the step still holds is not changed), and the `label`;
- the failures an assertion block collects: `ensure.all(...)`, a soft node, and `ensure.soft(...)` in a hard node, which is thrown when the step ends, after the handler has returned. Each failure's message and the error it keeps are masked, and so is the error the step also failed with, when it did;
- the un-awaited assertion that fails a step or a hook with `AM5001`, which quotes the first line of how the assertion failed;
- a `cause`, to any depth (a cycle is followed once), and the errors of an `AggregateError`;
- an error thrown in a `Before` or `After` hook, in a `BeforeFeature` or `AfterFeature` hook, in a process hook, in a fixture's teardown and in a `cleanup.add(...)`;
- a thrown string, and the strings in a thrown object; and any other field an error class adds, such as the headers of an HTTP client's error. A `message`, `cause` or similar field that is a getter, on the error or on its class, is read through the getter and masked; a getter that is not enumerable and is not one of these reporting fields is not called.

A step that fails with a secret in two of its assertions, here `ensure.soft` in a node that is hard, fails with one error, and the report holds the mask:

```ts
root.Given("the till accepts the token", ({ env, ensure }) => {
  ensure.soft(env.CAFE_TILL_TOKEN).toBe("another token");
  ensure.soft({ authorization: `Bearer ${env.CAFE_TILL_TOKEN}` }).toEqual({ authorization: "Bearer none" });
});
```

```text
2 assertions failed

1) toBe
   ensure(received).toBe(expected)
   Expected values to be strictly equal

   Expected: "another token"
   Received: "‹CAFE_TILL_TOKEN›"

2) toEqual
   ...
   Received: {"authorization": "Bearer ‹CAFE_TILL_TOKEN›"}
```

The `actual` of the first failure, and the one the reporter's diff is made from, is the string `‹CAFE_TILL_TOKEN›` as well. Text that holds no secret is not changed, and a mask is never masked again. An error is masked in place, a sealed one too (its fields keep their flags). Only an error that holds a secret where it cannot be written (a frozen one, a getter that cannot be redefined) is replaced by a copy with the same prototype, name and code; a frozen error with nothing to mask is returned as it is. The same holds for a field the error reads from its class or from the error it was made from. A value that cannot be copied (a `URL`, a stream) is replaced by its text when that holds a secret, and what is nested more than 64 levels deep (no real chain of causes is) by a note that it was not checked. An error the redactor cannot walk at all (a proxy that throws) is replaced by one that names the class and the code and holds no message, so a secret is never let through for the sake of the detail.

A base64 attachment is masked too. Its bytes are searched for each secret as the text it is written in (as written, URL-encoded, base64) and the match is replaced with the mask's bytes, so `attach("dump", bytes)` holding `pin=<secret>` is written with `pin=‹PIN›`. This works whether or not the bytes are valid UTF-8: a latin1 file, text with a byte order mark and an image with a readable `tEXt` chunk are all masked, and every other byte stays as it was. A secret stored in another encoding (UTF-16, compressed or encrypted data) is not found.

The value is known once the env that declares it is read, and the writer masks when it writes a scenario, so anything a scenario reads is covered. The feature source is written when the run starts, before any scenario has read its env, so a `.secret()` value typed into a feature file is masked there only when it was registered or set in the process environment under a secret-looking name.

**What is masked by name.** When every run starts, in the main process and in every worker (Vitest, Jest and Playwright as well as `--standalone`), whatever `--format` is, the redactor adds the process environment variables whose names contain `SECRET`, `TOKEN`, `PASSWORD`, `PASSWD`, `API_KEY`, `APIKEY`, `PRIVATE_KEY` or `CREDENTIAL` to the redactor, each under its own name (`SERVICE_TOKEN` is masked as `‹SERVICE_TOKEN›`). This is the fallback for a value no env declares `.secret()`. A name alone does not make a value a secret, so a value is skipped when it is shorter than eight characters, is a boolean word (`true`, `false`, `yes`, `no`, `on`, `off`, `null`, `undefined`, `none`) or is a plain number. `AUTH_TOKEN_REFRESH=false`, `API_KEY_ROTATION=true` and `TOKEN_TTL=3600` are left alone, because masking "false" or "3600" would damage every line that contains them. `SERVICE_TOKEN=tok-secret-9876` is masked. The rule is a floor: a short real secret in a variable with an unremarkable name is not found, so declare it `.secret()` in the env, or call `registerSecrets` when you write the stream from code. The redactor belongs to the process, so these values are masked in the run's errors, the console and the HTTP capture as well. A value of this kind that is under the floor is skipped without a warning: a name is only a guess, and only a declared `.secret()` is warned about.

A `.secret()` value typed into a feature file is visible in the stream's copy of the source, unless it was also set in the process environment under a secret-looking name or registered: the source is written when the run starts, before any env is read. Pass secrets to steps through the env, not through the feature text. That text is accepted as is: the value is already in git, and every run-time output is masked, so a lint for it may come after 1.0.

**What is masked by a listed name.** A variable whose name does not look secret is masked when its name is in `reporting.redact` in the config, for example `reporting: { redact: ["CAFE_RELAY_ADDRESS"] }`. The run reads the value when it starts, from the same layers as its `env` (the project's `.env`, `.env.<profile>`, `.env.local` and `.env.<profile>.local` files, then the process environment), in the main process and in every worker, and masks it as `‹CAFE_RELAY_ADDRESS›`. The config holds names only: an entry that is not a variable name fails config validation. A name that is not set, or is empty, is ignored. The 6-character floor applies, with the same AM2530 warning. See [`reporting.redact`](./configuration.md#reportingredact).

**HTTP exchanges, by header, parameter and field name.** The redactor masks by value. An HTTP exchange can also be masked by what a header, a query parameter or a JSON field is called, for a value no env declares: the config's [`reporting.mask`](./configuration.md#reportingmask) and an HTTP client's `mask` (see [masking by name](../api/http-client.md#masking-by-name)). The record of an exchange, the `capture` text and a failed check are written through that one pass, so what it masks is masked in the stream and in the report alike.

## Limits

- Long error messages are cut at 16,384 characters and stack traces at 32,768, with a note of how much was cut (`maxMessageLength`, `maxStackLength`).
- Retries: a scenario that runs again is written as the same `testCase` with the next `attempt` (a revised `testCase` when a later attempt reaches a new hook). `willBeRetried` is `true` on every attempt that was followed by another, and `false` on the last. A scenario a [quarantine](./quarantine.md#what-a-run-does) entry holds is written as the failure it is, with its step `FAILED`, and its scenario-outcome record has `"quarantine": { "state": "held", "reason": "...", "owner": "...", "since": "2026-12-13" }` (`state` is `passed` for an entry that holds nothing, AM7005); `testRunFinished.success` is `true` when held scenarios are the only ones that failed. A scenario that passes after a failed attempt is the shape Cucumber itself uses for a retry (the first attempt `FAILED` with `willBeRetried: true`, the second `PASSED`), and Autometa adds a [scenario-outcome record](#autometa-media-types) that says it was flaky.
- Repetitions: a repeated scenario is one `testCase` for each repetition, all with the scenario's `pickleId` ([Repeated scenarios](#repeated-scenarios)); a retry inside a repetition is the next `attempt` of that repetition's test case, so a repetition and a retry are never confused.
- `stepMatchArguments` are not written yet, so a reader cannot highlight the matched parameters in a step.
- Events are per process. Only the standalone runtime writes the stream today. Under Vitest, Jest or Playwright each worker would write its own file and the files would be merged; that comes in a later release.
