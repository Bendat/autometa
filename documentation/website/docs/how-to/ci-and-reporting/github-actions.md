---
title: "Run in GitHub Actions"
sidebar_label: "Run in GitHub Actions"
description: "Run a suite on every pull request with GitHub Actions: one job or several, with secrets, the run's files and a report."
slug: /how-to/ci-and-reporting/github-actions
---

# Run in GitHub Actions

This page runs your suite on every pull request and on every push to `main`, keeps the result of each run, and splits the suite across jobs when one is too slow.

## Before you start

You have a suite that runs under `pnpm exec autometa run --standalone`, `@autometa/report` in the project (`pnpm add --save-dev @autometa/report`), `pnpm-lock.yaml` committed, and a repository on GitHub with Actions turned on. The workflows below are those of `examples/cafe-guide` in the Autometa repository, the finished project of the [café guide](../../guide/part-4/run-in-ci.md). For another package manager, change the set-up, install and run lines.

## 1. Run the suite in one job

Save this as `.github/workflows/features.yml`:

```yaml title=".github/workflows/features.yml" file=examples/cafe-guide/integration/how-to/one-job.yml region=one-job
name: Features in one job

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  features:
    runs-on: ubuntu-latest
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
      - run: pnpm exec autometa run --standalone -e ci --format messages:reports/run.ndjson
        env:
          CAFE_API_KEY: ${{ secrets.CAFE_API_KEY }}
          CAFE_LOYALTY_KEY: ${{ secrets.CAFE_LOYALTY_KEY }}
      # Keep the run even when it failed: that is when it is wanted.
      - if: always()
        run: pnpm exec autometa-report reports/run.ndjson --out reports/report.html
      - if: always()
        uses: actions/upload-artifact@v4
        with:
          name: features
          path: reports/
```

- `version: 10` is the pnpm the job installs. A `package.json` with a `packageManager` field names it instead, and then the line goes.
- Autometa needs Node.js 22.19 or later, which `node-version: 22` gives.
- `-e ci` selects the `ci` [profile](../../reference/technical/cli.md#environments-profiles). Leave it out if your config has none.
- A project in a folder of a larger repository needs `working-directory` on the run steps, and an artefact `path` that starts from the repository's root.

## 2. Keep the result

The last two steps of that job have `if: always()`, so they run when the suite failed:

```yaml title=".github/workflows/features.yml" file=examples/cafe-guide/integration/how-to/one-job.yml region=one-job-artifacts
# Keep the run even when it failed: that is when it is wanted.
- if: always()
  run: pnpm exec autometa-report reports/run.ndjson --out reports/report.html
- if: always()
  uses: actions/upload-artifact@v4
  with:
    name: features
    path: reports/
```

The artefact holds `run.ndjson`, the [Messages stream](../../reference/technical/messages.md) of the run, and `report.html`, the [report](../../reference/technical/report.md) built from it. Download it from the run's summary page. The report is one file, and needs no server.

## 3. Give the run its secrets

A secret reaches the run as an environment variable of the step, and an environment variable wins over every `.env` file:

```yaml title=".github/workflows/features.yml" file=examples/cafe-guide/integration/how-to/one-job.yml region=one-job-run
- run: pnpm exec autometa run --standalone -e ci --format messages:reports/run.ndjson
  env:
    CAFE_API_KEY: ${{ secrets.CAFE_API_KEY }}
    CAFE_LOYALTY_KEY: ${{ secrets.CAFE_LOYALTY_KEY }}
```

Add each one under **Settings**, **Secrets and variables**, **Actions**. Name your own variables in place of the café's.

A secret that is not set, or that GitHub withholds from a pull request from a fork, arrives empty. An empty variable counts as not set, so the value of the `.env` files or the default applies. A required variable with neither is reported before any scenario runs on it. Declare a secret with `.secret()` so that Autometa masks it: see [Mask secrets](../http-and-apis/mask-secrets.md).

To find out what a run would miss without running it, add [`autometa env check`](../checking/check-the-environment.md) as a step before the run.

## 4. Split the suite across jobs

When one job is too slow, ask the CLI how to divide the feature files:

```bash
pnpm exec autometa list --format github-matrix --shards 2
```

```text title="Output" output=list-shards
{"include":[{"name":"shard 1/2","shard":1,"shards":2,"features":9,"scenarios":11,"args":"src/features/board.feature src/features/environment.feature src/features/loyalty/waking.feature src/features/menu.feature src/features/opening.feature src/features/orders/customers.feature src/features/orders/orders.feature src/features/payment.feature src/features/vouchers.feature"},{"name":"shard 2/2","shard":2,"shards":2,"features":8,"scenarios":12,"args":"src/features/collecting.feature src/features/loyalty/loyalty.feature src/features/matching.feature src/features/ordering.feature src/features/orders/counter/counter.feature src/features/orders/takeaway/takeaway.feature src/features/published-menu.feature src/features/tabs.feature"}]}
```

If your `ci` profile changes which features run (`test.tagFilter`, `test.exclude`, `roots.features`), give `list` the same `-e ci` as the run, so the shards are cut from the same set.

One job writes that line to its outputs, and a second job runs once for each entry, with `args` naming its feature files. Replace the workflow with this one:

```yaml title=".github/workflows/features.yml" file=examples/cafe-guide/.github/workflows/features.yml region=ci-workflow
name: Features

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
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
# A step of the `features` job, between the run and the upload.
      # Build the report even when the run failed: that is when it is wanted.
      - if: always()
        run: pnpm exec autometa-report reports/run.ndjson --title "shard ${{ matrix.shard }}" --out reports/report.html
# The last step of the `features` job.
      - if: always()
        uses: actions/upload-artifact@v4
        with:
          name: features-shard-${{ matrix.shard }}
          path: reports/
```

Each shard uploads an artefact of its own, with its own report. To shard by group or module instead of by size, see [Job matrices](../../reference/technical/cli.md#job-matrices). Within one job, [`--workers`](../running/parallel-feature-files.md) runs feature files side by side.

### One report for all the shards

To have one report for the whole suite, add a third job under `jobs:`. It waits for every shard, downloads what each uploaded into a folder of its own, and names every `run.ndjson` to `autometa-report`:

```yaml title=".github/workflows/features.yml" file=examples/cafe-guide/integration/how-to/report-job.yml region=report-job
# A third job, under `jobs:` beside `plan` and `features`.
  report:
    needs: features
    # Also when a shard failed.
    if: always()
    runs-on: ubuntu-latest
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
      - uses: actions/download-artifact@v4
        with:
          pattern: features-shard-*
          path: shards
      - run: pnpm exec autometa-report $(find shards -name run.ndjson) --out reports/report.html
      - uses: actions/upload-artifact@v4
        with:
          name: features-report
          path: reports/report.html
```

`features-report` holds every scenario once, with the totals of all the shards. A shard that uploaded no file is missing from it, and the command cannot tell, so read the job's result as well as the report. [One report from several shards](../../reference/technical/report.md#one-report-from-several-shards) says how the files are combined.

## What fails the job

The job takes the exit code of `autometa run`:

| Exit code | The run |
| --- | --- |
| `0` | Passed. Skipped, pending and [held](../running/quarantine-a-scenario.md) scenarios do not fail it, and neither does a flaky one. |
| `1` | A scenario or a hook failed. |
| `2` | The config or the project is wrong, or a flag is. |
| `3` | The config file, a step file or a support file did not load. |
| `4` | `--strict`, and a check before the run reported a problem. |

The [CLI reference](../../reference/technical/cli.md#exit-codes) has every case. On Vitest, Jest or Playwright the runner's own exit code is passed through, so test for a non-zero code rather than for `1`.

## Report history

A job starts with an empty disk, so a report knows of one run. To keep a history from run to run, and publish the latest report, see [Keep report history on GitHub Pages](./keep-report-history-on-github-pages.md). Build that history from the whole suite, not from one shard: from a run in one job, or from every shard's file, as [the report job](#one-report-for-all-the-shards) does, with `--history` and `--append` added.

## Check it worked

Open a pull request. The workflow appears among its checks. When it has finished, the run's summary page lists an artefact for each job; open `report.html` from it. To see a failure reach the report, break a step on a branch and push.

## Related

- [Run in CI](../../guide/part-4/run-in-ci.md), the same workflow explained part by part
- [Build a report, with history](./build-a-report.md)
- [Select what runs](../running/select-what-runs.md)
