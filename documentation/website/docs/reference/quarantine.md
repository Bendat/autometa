---
sidebar_position: 5
---

# The quarantine file

A scenario that fails for a reason that is known, and is being fixed, can be **quarantined**: listed in one file, with a reason, an owner and the day it began, so that it is not lost in a red run and not hidden by a green one. The file is `autometa.quarantine.json`, in the project root (the folder of the config file). It replaces the `@failing` and `@fails` tags, which reported a failing scenario as passed and carried no owner and no date.

Why a file and not a tag: a tag is in the feature, reviewed with the scenario's text, with no owner and no date. A file is one place `CODEOWNERS` can protect and a report can list. It is JSON because every tool and every agent can write it, and a worker reads it with no extra dependency.

:::note What is in this release
The file is read and checked: [`autometa verify`](./cli.md#autometa-verify) and the [preflight](./cli.md#the-preflight) of `autometa run` report an invalid entry, an expired one, one that names nothing and one that names too much (the four codes [below](#the-codes)), and the project hands each feature the entries that hold in it (`quarantine` on the feature's entry, see [For tools and hosts](#for-tools-and-hosts)). A run does not hold a quarantined scenario yet: until it does, a scenario with an entry runs, and fails the run, as any other. What a run will do with an entry (run the scenario, report it as quarantined, and not fail the run for it) is the next change.
:::

## Without the file

Absent means no entries. There is no config key for the file in 1.0, and no command that writes it: edit it like any other file.

## The file

```json title="autometa.quarantine.json"
{
  "version": 1,
  "entries": [
    {
      "feature": "features/checkout/refunds.feature",
      "scenario": "Refund a split payment",
      "reason": "The refund service answers 500 for split payments",
      "owner": "payments-team",
      "since": "2026-12-13",
      "expires": "2027-01-31",
      "issue": "https://tracker.example.test/PAY-123"
    },
    {
      "feature": "features/checkout/pay.feature",
      "rule": "Vouchers",
      "scenario": "Pay with <method>",
      "example": { "method": "voucher" },
      "reason": "Voucher balance is not updated",
      "owner": "ana",
      "since": "2026-12-10"
    },
    { "id": "checkout-17", "reason": "Rounding differs on staging", "owner": "payments-team", "since": "2026-12-01" }
  ]
}
```

The three entries show the three ways to name a scenario: by its file and name, by its file, rule and name with the rows of an outline, and by an `@id:` tag.

## The keys

### The file

| Key | Required | What it is |
| --- | --- | --- |
| `version` | yes | `1`. |
| `entries` | yes | An array of entries. It may be empty. |
| `$schema` | no | Ignored by Autometa; an editor may use it. |

Any other key is refused ([AM7001](./error-codes.md#am7001)).

### An entry

| Key | Required | What it is |
| --- | --- | --- |
| `feature` | with `scenario` | The feature file, relative to the project root, with forward slashes. |
| `scenario` | with `feature` | The scenario's name as written. For an outline, with its `<placeholders>`: `Pay with <method>`, not `Pay with voucher`. |
| `rule` | no | The name of the `Rule:` the scenario is under. Needed only when two scenarios of the feature share a name. |
| `id` | instead of `feature` and `scenario` | The value of an `@id:<value>` tag on the scenario or outline: `@id:checkout-17` is `"checkout-17"`. |
| `example` | no | For an outline: an object of column names and the text each must have, `{ "method": "voucher" }`. The entry then covers the rows whose named cells equal these strings (all of them must). Without it the entry covers every row. |
| `reason` | yes | Why the scenario is quarantined. It is the entry's comment: JSON has none. |
| `owner` | yes | Who is fixing it: a person or a team. |
| `since` | yes | The day it was quarantined, `YYYY-MM-DD`. It may not be in the future. |
| `expires` | no | The last day the entry holds, `YYYY-MM-DD`, in UTC. The entry holds through that day: on the day after it is [expired](#the-codes). It may not be before `since`. |
| `issue` | no | A link or key for the tracker item. Autometa shows it and follows nothing. |

An entry names its scenario by `id`, or by `feature` and `scenario` (and `rule`), never both. Any other key is refused ([AM7001](./error-codes.md#am7001)); so is a missing `reason`, `owner` or `since`, a date that is not a real `YYYY-MM-DD`, and an `example` that is not a non-empty object of strings.

## Which scenario an entry names

- **By path and name.** `feature` is compared with the feature file's path, `scenario` with the name as written, and `rule` (when given) with the rule's name. A line number is never used, so moving a scenario within its file changes nothing.
- **By `@id:`.** Tag the scenario or outline `@id:checkout-17` and name it `"id": "checkout-17"`. The tag survives a rename and a move to another file, so a team that renames often should tag what it quarantines. A tag written on the feature or a rule is inherited by every scenario under it, so an `id` on such a tag names all of them ([AM7004](#the-codes)).
- **An outline's rows.** An outline is one scenario with several rows. An entry without `example` covers every row. With `example` it covers the rows whose named cells equal the given strings, in any Examples block. Two entries for two different rows of one outline are fine; two that cover a row in common are not.

The whole project is searched, whatever `-g`, `-m`, `--tags` or a path selected. That is what lets a scenario that this run leaves out still be checked, and an entry that names nothing be found.

### An outline, with the rows picked out

```gherkin title="features/checkout/pay.feature"
Feature: Pay

  Scenario: Pay by card
    Given a card

  Rule: Vouchers
    Scenario Outline: Pay with <method>
      Given a <method> method

      Examples:
        | method  |
        | voucher |
        | card    |

  @id:refund-split
  Scenario: Refund a split payment
    Given a card

  Scenario: Refund in full
    Given a card
```

Five entries, written as they might be after a bad week:

```json title="autometa.quarantine.json"
{
  "version": 1,
  "entries": [
    {
      "feature": "features/checkout/pay.feature",
      "scenario": "Pay by card",
      "reason": "The card service answers 500 on the test stage",
      "owner": "payments-team",
      "since": "2026-12-01"
    },
    {
      "feature": "features/checkout/pay.feature",
      "rule": "Vouchers",
      "scenario": "Pay with <method>",
      "example": { "method": "voucher" },
      "reason": "The voucher balance is not updated",
      "owner": "ana",
      "since": "2026-12-10"
    },
    {
      "id": "refund-split",
      "reason": "Rounding differs on the test stage",
      "owner": "payments-team",
      "since": "2026-12-01",
      "issue": "https://tracker.example.test/PAY-123"
    },
    {
      "feature": "features/checkout/pay.feature",
      "scenario": "Refund the lot",
      "reason": "The refund service answers 500",
      "owner": "payments-team",
      "since": "2026-12-01"
    },
    {
      "feature": "features/checkout/pay.feature",
      "scenario": "Refund in full",
      "reason": "The refund service is down for maintenance",
      "owner": "payments-team",
      "since": "2026-11-20",
      "expires": "2026-12-05"
    }
  ]
}
```

The first holds the scenario `Pay by card`. The second holds the one row of `Pay with <method>` whose `method` is `voucher`, and leaves the `card` row alone. The third holds `Refund a split payment` by its tag. The fourth names `Refund the lot`, which does not exist (it was called `Refund in full` before it was renamed). The fifth expired on 2026-12-05. `autometa verify` says so:

```bash
pnpm exec autometa verify
```

```text
Profile: default

  parse    ok       92 ms
  resolve  failed   16 ms     2 findings
  bind     skipped  blocked-by:resolve

Quarantine entries that hold nothing (1)
  AM7002: autometa.quarantine.json, entries[4]: the entry for features/checkout/pay.feature, "Refund in full" expired on 2026-12-05, so it holds nothing and the scenario runs as any other. Owner: payments-team, since 2026-11-20. Reason: The refund service is down for maintenance.
    Fix the scenario and remove the entry, or move "expires" later if the work is still going on.  (autometa.quarantine.json)

Warnings (1)
  AM7003: autometa.quarantine.json, entries[3]: the entry for features/checkout/pay.feature, "Refund the lot" matches no scenario. Owner: payments-team, since 2026-12-01. Reason: The refund service answers 500.
    If the scenario was renamed or moved, correct the entry (or tag the scenario with @id:<value> and name it by id); if it was deleted or fixed, remove the entry.  (autometa.quarantine.json)

Checked 4 steps in 4 scenarios across 1 feature.
Not ok (exit 4).
Rerun: autometa verify
rev 998715493b9e
```

The file is checked against the whole project: `-g`, `-m`, `--tags`, paths and a `modules.relativeRoots` module filter do not narrow it, and `verify --changed` treats a change to the file as a change to every feature, so an expired or ambiguous entry is never skipped.

Every finding names the entry by its index in `entries` (`entries[4]`), so you can find it in the file. In the [JSON report](./cli.md#the-verify-json-report) the finding's `location.file` is `autometa.quarantine.json` and `details.entry` is that index.

## The codes

| Code | What | Severity | Exit code |
| --- | --- | --- | --- |
| [`AM7001`](./error-codes.md#am7001) | The file is not valid: not JSON, a wrong shape, an unknown key, a missing `reason`, `owner` or `since`, a bad date, `expires` before `since`, `since` in the future, `id` together with `feature`. | error | `2`, from every command that loads the project. A host started directly (`vitest run`) fails the feature's load. |
| [`AM7002`](./error-codes.md#am7002) | An entry has expired. It holds nothing. | error | `4` from `verify`. `run` prints it and goes on; `--strict` stops it with `4`. |
| [`AM7003`](./error-codes.md#am7003) | An entry matches no scenario. | warning | `0`; `4` under `--strict`. |
| [`AM7004`](./error-codes.md#am7004) | An entry matches more than one scenario, or two entries match one. Neither holds anything. | error | As `AM7002`. |

An entry that matches nothing is a warning and not an error because the dangerous case is loud already: rename a quarantined scenario and its entry stops matching, so the scenario fails the run. What is left is debt (the scenario was deleted, or fixed and the entry forgotten), which `--strict` turns into a failure. A team that wants the file kept exact runs its gate with `autometa verify --strict`.

An entry that is expired, matches nothing or matches too much holds nothing. Autometa never guesses which scenario was meant.

Since 1.0 `@failing` and `@fails` are plain tags: they do nothing, and the scenario that carries one runs and reports what it does. [AM2402](./error-codes.md#am2402) is the warning for each one, with the entry to write in its place.

## Moving from `@failing` and `@fails`

Before 1.0 a `@failing` tag inverted the result, so the scenario passed when it failed. A known failure is now an entry with a reason, an owner and today's date. The scenario runs and reports its failure as a failure. The warning shows the entry, with the feature's path and the scenario's name filled in:

```gherkin
# Before
@failing
Scenario: Declined card shows an error
```

```json
{ "feature": "features/payments.feature", "scenario": "Declined card shows an error", "reason": "The provider answers 500 for declined cards", "owner": "payments-team", "since": "2026-12-13" }
```

Remove the tag and add the entry. For a tag on a feature or a rule, add an entry for each scenario under it.

## For tools and hosts

The project reads the file once and matches it to every scenario. The result is on the project model (`model.quarantine`: each entry, with its index, whether it holds, and the scenario or rows it names), and so in the manifest `autometa run` writes. Each feature's entry has the part that holds in it:

```ts
const entry = await featureEntry("features/checkout/pay.feature", load);

entry.quarantine;
// [
//   { index: 1, line: 7, rows: [0], entry: { rule: "Vouchers", scenario: "Pay with <method>", ... } }
// ]
```

`line` is the scenario's line in the feature and `rows` the positions of the outline's rows the entry covers (counted across the Examples blocks in file order; absent when the entry covers the whole scenario). An entry that is expired, names nothing or is ambiguous is not there. The pure parts, `parseQuarantine` and `matchQuarantine`, are exported from `@autometa/project/pure`: they read no file and take the day as an argument, so a test can pass any day.

The [`examples/cli-tags-dry-run`](https://github.com/Bendat/autometa/tree/main/examples/cli-tags-dry-run) project runs this as a playbook (`integration/quarantine.test.ts`): `configs/quarantine` has a file with two entries that the Vitest host and the standalone runtime load, and `configs/quarantine-invalid` has an entry with no owner, which `autometa run` and a `vitest run` started directly both refuse with AM7001.
