---
title: "Run in CI"
sidebar_label: "17 Run in CI"
description: "Run the café's scenarios on every pull request with GitHub Actions, split across jobs, with the run's file kept as an artefact."
slug: /guide/run-in-ci
---

# Run in CI

By the end of this chapter every pull request runs the café's scenarios on GitHub Actions, split across two jobs, and keeps what each job ran.

## What a CI job needs from a run

Three things, and the CLI has each:

- **An exit code.** `autometa run` exits `0` when the run passed, `1` when a scenario failed, and with another number when the run could not be trusted to mean anything: a broken config is `2`, a step file that does not load is `3`. A held or pending scenario does not fail the run. The [exit codes](../../reference/technical/cli.md#exit-codes) are listed in the reference.
- **A file to keep.** `--format messages:reports/run.ndjson` writes every scenario, step and attachment of the run, which [the report](./read-the-report.md) is built from. It is an option of the standalone runtime, so the job runs on it.
- **Its own environment.** `-e ci` selects the `ci` profile, which reads `.env.ci` on top of `.env`.

## Split the work

The jobs should not carry a list of feature files that someone has to keep up to date. Ask the CLI for one:

```bash
pnpm exec autometa list --format github-matrix --shards 2
```

```text title="Output" output=list-shards
{"include":[{"name":"shard 1/2","shard":1,"shards":2,"features":8,"scenarios":11,"args":"src/features/board.feature src/features/loyalty/waking.feature src/features/matching.feature src/features/menu.feature src/features/ordering.feature src/features/orders/takeaway/takeaway.feature src/features/published-menu.feature src/features/tabs.feature"},{"name":"shard 2/2","shard":2,"shards":2,"features":9,"scenarios":13,"args":"src/features/collecting.feature src/features/environment.feature src/features/loyalty/loyalty.feature src/features/opening.feature src/features/orders/counter/counter.feature src/features/orders/customers.feature src/features/orders/orders.feature src/features/payment.feature src/features/vouchers.feature"}]}
```

`list` counts what would run, so a scenario outline counts once for each row of its examples, as in chapter 14.

Each entry is one job: a name, how much it holds, and `args`, the feature files to hand to `autometa run`. The shards are balanced by the number of scenarios. [Job matrices](../../reference/technical/cli.md#job-matrices) can also split by group or module.

## The workflow

Save this as `.github/workflows/features.yml`, in the three parts below. It runs on a pull request and on a push to `main`:

```yaml title=".github/workflows/features.yml" file=examples/cafe-guide/.github/workflows/features.yml region=ci-head
name: Features

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
```

The first job asks for the matrix. The assignment is on a line of its own so that a failing `autometa list` fails the step:

```yaml title=".github/workflows/features.yml" file=examples/cafe-guide/.github/workflows/features.yml region=ci-plan
# The first job, under `jobs:`: it splits the suite.
  plan:
    runs-on: ubuntu-latest
    outputs:
      matrix: ${{ steps.shards.outputs.matrix }}
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
        with:
          version: 10
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      # Two jobs of about the same size, however the suite is split into groups.
      - id: shards
        run: |
          matrix="$(pnpm exec autometa list --format github-matrix --shards 2)"
          echo "matrix=$matrix" >> "$GITHUB_OUTPUT"
```

The second runs one job for each entry. `fail-fast: false` lets every shard finish, so one failure does not hide another:

```yaml title=".github/workflows/features.yml" file=examples/cafe-guide/.github/workflows/features.yml region=ci-features
# The second job, under `jobs:` beside `plan`: one of these runs for each entry of the matrix.
  features:
    needs: plan
    runs-on: ubuntu-latest
    strategy:
      fail-fast: false
      matrix: ${{ fromJSON(needs.plan.outputs.matrix) }}
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
        with:
          version: 10
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      # `-e ci` reads `.env.ci` on top of `.env`. A real value comes from the repository's secrets, never from a committed
      # file. A secret that is not set arrives empty, which counts as not set, so the file's demo value is used.
      - run: pnpm exec autometa run --standalone -e ci --format messages:reports/run.ndjson ${{ matrix.args }}
        env:
          CAFE_API_KEY: ${{ secrets.CAFE_API_KEY }}
          CAFE_LOYALTY_KEY: ${{ secrets.CAFE_LOYALTY_KEY }}
```

The last step keeps the shard's `reports` folder, whether or not the run passed:

```yaml title=".github/workflows/features.yml" file=examples/cafe-guide/.github/workflows/features.yml region=ci-upload
# The last step of the `features` job.
      - if: always()
        uses: actions/upload-artifact@v4
        with:
          name: features-shard-${{ matrix.shard }}
          path: reports/
```

`version: 10` is the pnpm the job installs. A `package.json` with a `packageManager` field names it instead, and then the line goes. `--frozen-lockfile` needs `pnpm-lock.yaml` in the repository.

## Secrets

The café's keys have demo values in `.env`, so the workflow runs as it is. A real key is a repository secret, handed to the run step as an environment variable, which wins over every file. A variable that arrives empty counts as not set, so a repository without the secret, or a pull request from a fork, falls back to the file.

Autometa masks a variable declared `.secret()` wherever the client writes text, and CI ignores `.env.local`. [Mask secrets](../../how-to/http-and-apis/mask-secrets.md) says what is covered.

## Run it

Run what each job runs, without the file arguments, before you push:

```bash
pnpm exec autometa run --standalone -e ci
```

```text title="The last lines" output=run-ci-profile
Environment: ci | Total: 26 | Passed: 24 | Held: 1 | Pending: 1 | Duration: 300 ms
quarantined: 1 held, 0 passing
  ◇ Vouchers › Paying with a voucher (The café does not accept vouchers: it answers 501; payments-team, since 2026-12-14)
```

Then open a pull request. The **Features** workflow shows the `plan` job and two `features` jobs, and each of those has an artefact with its `run.ndjson`.

## What you have now

A workflow that runs the whole suite on every change, in parallel jobs that need no upkeep, and fails for the right reasons. [Run in GitHub Actions](../../how-to/ci-and-reporting/github-actions.md) has the whole workflow in one place, with a shorter one for a suite that fits in one job.

## Next

[Read the report](./read-the-report.md) turns a run's file into one page you can open.
