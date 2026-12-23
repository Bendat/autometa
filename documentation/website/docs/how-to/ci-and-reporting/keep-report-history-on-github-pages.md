---
title: "Keep report history on GitHub Pages"
sidebar_label: "Report history on Pages"
description: "Keep the history and the released reports of a suite on a branch, and deploy the latest report with GitHub Pages, so every run after the first sees the runs before it."
slug: /how-to/ci-and-reporting/keep-report-history-on-github-pages
---

# Keep report history on GitHub Pages

The [report](../../reference/technical/report.md) has a History tab, trends and a flaky mark only when it has a history file: one line for each run, kept from run to run. A CI runner starts empty every time, so the file has to be kept somewhere that outlives the run. This page keeps it, and the copies of released reports, on a `report-history` branch. GitHub Pages serves the site, which the workflow deploys with the Actions deployment, so a push to the branch does not publish anything by itself. Main adds each run to the history. A pull request reads main's history and changes nothing.

## Before you start

You have a suite that writes its Messages file (`pnpm exec autometa run --standalone --format messages`), `@autometa/report` in the project (`pnpm add -D @autometa/report`), and a repository on GitHub with Actions turned on. The example below is for pnpm; change the install and run lines for your package manager.

## 1. Create the branch and turn on Pages once

The publish job pushes to `report-history` but does not create it, so make the branch first, with no files in it:

```bash
git switch --orphan report-history
git commit --allow-empty -m "chore: start report history"
git push origin report-history
git switch main
```

Then, in the repository's **Settings**, open **Pages**, and under **Build and deployment** choose **Source: GitHub Actions**. Do not choose a branch: the workflow deploys the site itself. GitHub creates the `github-pages` environment on the first deployment.

## 2. The workflow

Save this as `.github/workflows/report-pages.yml`. It has two jobs. `pull-request` runs on a pull request, reads the history, builds a report and uploads it as an artifact, and writes nothing. `publish` runs on a push to `main` and on a published release. It adds the run to the history, pushes the `report-history` branch, and deploys the site: the latest report at `/`, the history at `/history.jsonl`, and after a release a copy of the report at `/releases/<tag>/`.

```yaml title=".github/workflows/report-pages.yml"
name: Report pages

on:
  push:
    branches: [main]
  release:
    types: [published]
  pull_request:

jobs:
  # A pull request reads the history and builds its report. It writes nothing.
  pull-request:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    permissions:
      contents: read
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

      - name: Run the suite
        id: tests
        run: pnpm exec autometa run --standalone --format messages:reports/run.ndjson
        continue-on-error: true # the report is built and uploaded for a failing run too

      - name: Read the history and build the report
        run: |
          mkdir -p reports
          git fetch --no-tags origin report-history:refs/remotes/origin/report-history
          git show origin/report-history:history.jsonl > reports/history.jsonl 2>/dev/null || rm -f reports/history.jsonl
          pnpm exec autometa-report reports/run.ndjson --history reports/history.jsonl \
            --title "Cafe suite" \
            --source-url "https://github.com/${{ github.repository }}/blob/{commit}/{path}#L{line}" \
            -o reports/index.html

      - uses: actions/upload-artifact@v4
        with:
          name: report
          path: reports/index.html

      # Last, so the report above is uploaded first, and the job fails only at the end.
      - name: Fail the job if the tests failed
        if: steps.tests.outcome == 'failure'
        run: exit 1

  # Main and releases add this run to the history, push the branch, and deploy the site with GitHub Pages.
  publish:
    if: github.event_name != 'pull_request'
    runs-on: ubuntu-latest
    permissions:
      contents: write # to push the history branch
      pages: write # to deploy the site
      id-token: write # the deployment's OIDC token
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    # One publish at a time: two runs must not race to push the branch or to deploy the site.
    concurrency:
      group: report-pages
      cancel-in-progress: false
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

      - name: Run the suite
        id: tests
        run: pnpm exec autometa run --standalone --format messages:reports/run.ndjson
        continue-on-error: true # the history keeps the failing runs too

      - name: Check out the history branch
        run: |
          git fetch --no-tags origin report-history:refs/remotes/origin/report-history
          git worktree add --detach report-branch origin/report-history

      - name: Add this run to the history and build the report
        run: |
          mkdir -p reports
          cp report-branch/history.jsonl reports/history.jsonl 2>/dev/null || rm -f reports/history.jsonl
          pnpm exec autometa-report reports/run.ndjson --history reports/history.jsonl --append --history-limit 500 \
            --title "Cafe suite" \
            --source-url "https://github.com/${{ github.repository }}/blob/{commit}/{path}#L{line}" \
            -o reports/index.html

      - name: Push the history branch
        env:
          TAG: ${{ github.event.release.tag_name }}
          SHA: ${{ github.sha }}
        run: |
          cp reports/history.jsonl report-branch/history.jsonl # only the history file: the lock files stay out
          if [ -n "$TAG" ]; then
            mkdir -p "report-branch/releases/$TAG"
            cp reports/index.html "report-branch/releases/$TAG/index.html"
          fi
          cd report-branch
          git add -A
          git -c user.name="github-actions[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
            commit -m "chore: record report for ${SHA:0:7}" || echo "Nothing changed"
          git push origin HEAD:refs/heads/report-history

      - name: Assemble the site
        run: |
          rm -rf site && mkdir site
          cp reports/index.html site/index.html
          cp reports/history.jsonl site/history.jsonl
          if [ -d report-branch/releases ]; then cp -R report-branch/releases site/releases; fi

      - uses: actions/upload-pages-artifact@v5
        with:
          path: site

      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v5

      # Last, so the site above is deployed first, and the job fails only at the end.
      - name: Fail the job if the tests failed
        if: steps.tests.outcome == 'failure'
        run: exit 1
```

Both jobs run the suite in a step with `continue-on-error`, so a failing test does not stop the rest: the report is built, uploaded, and, on main, published. The final step then fails the job, so a failing run still shows red in the pull request or on main. The order is the point: the report must upload and publish before the job fails.

## 3. What each event does

| Event | Runs the suite | Adds to the history | Publishes |
| --- | --- | --- | --- |
| Push to `main` | yes | yes (`--append`) | the `report-history` branch, and the site: the report at `/`, the history |
| Published release | yes | yes (`--append`) | the same, and a copy of the report at `/releases/<tag>/` |
| Pull request | yes | no: `--history` only, so the history is read and left as it is | nothing: the report is an artifact of the run |

The pull request's report compares its run with main's history, shown last as the newest point, and never becomes a point of main. This is the rule the [report reference](../../reference/technical/report.md#history-and-trends) gives.

## 4. The flags the workflow uses

Each flag is one that `autometa-report` takes; `autometa-report --help` lists them all.

| Flag | What the workflow does with it |
| --- | --- |
| `reports/run.ndjson` | The Messages file the suite wrote (the first argument) |
| `--history <file>` | The history file, read on every event. A file that is not there yet is an empty history |
| `--append` | Adds this run to the history file, on `publish` only. A run already in it is replaced, not repeated |
| `--history-limit <n>` | Keeps the newest `n` runs, here 500. The default is 30 |
| `--title <text>` | The title beside "Autometa Report" |
| `--source-url <url>` | Links a step to its line on GitHub, with `{commit}`, `{path}` and `{line}` |
| `-o <file>` | Where the HTML goes |

`--append` and `--history-limit` need `--history`, or the command stops with [AM3409](../../reference/technical/error-codes.md#am3409).

The actions are pinned to the major versions current when this page was written: `actions/upload-pages-artifact@v5` (its one required input is `path`) and `actions/deploy-pages@v5` (it takes the artifact `github-pages` by default and the job's `pages: write` and `id-token: write` permissions). Check each action's README for its current version before you copy the file.

## Caveats

- **The report is public when the site is.** A report shows scenario names, steps and failure messages. On a public repository anyone can read them. The history file holds only keys and numbers (no names, steps or messages), so it is safe to publish, but the report is not. Pages on a private repository needs a plan that includes it, and a site restricted to your organization is what most teams want.
- **A release deployment must be allowed by the environment.** A release runs on a tag, not a branch. If the `github-pages` environment limits deployments to branches, the release deploy is refused; allow tags in the environment's deployment branches and tags settings.
- **The history grows, bounded by the limit.** Each run adds about 30 bytes for each scenario (1.3 KB for the 48-scenario cafe suite), and `--history-limit 500` keeps the file at 500 runs. The branch also gets one commit for each publish. To keep the branch's own history short you can force-push a single commit each time; that drops the older commits, which you may want to keep.
- **A release of a commit that main has already added adds a second point.** The release run is a different run from the push that merged the commit, so both are in the history. If you release from a commit main has already published, split the build step in two: one with `--append` and `if: github.event_name == 'push'`, and one without `--append` and `if: github.event_name == 'release'`. The release then reads the history, and still publishes its copy under `/releases/`.
- **Every publish rebuilds, commits and deploys.** The workflow publishes on every run. Skipping a publish when nothing changed is not built, so each push to `main` adds a commit to `report-history` and a deployment.
- **Only `history.jsonl` is committed to the branch.** The report writes lock files (`history.jsonl.lock.1`, and so on) beside the history when two builds append at once. The workflow copies `history.jsonl` alone, so the locks stay out of the branch. Keep them out of any cache too.
- **Until the first publish has run, a pull request has no history.** The first pull request says "1 run with this one", and the first publish to `main` starts the history.
- **The Actions cache is the fallback.** The [cache example](../../reference/technical/report.md#history-and-trends) in the report reference works without a branch, but GitHub evicts a cache that has not been used for a week, so this page's branch is the default.

## Check it on your machine

Build a report from a run, and read the history the same way the pull request does:

```bash
pnpm exec autometa run --standalone --format messages:reports/run.ndjson
pnpm exec autometa-report reports/run.ndjson --history reports/history.jsonl --append --history-limit 500 -o reports/index.html
pnpm exec autometa-report reports/run.ndjson --history reports/history.jsonl -o reports/pr.html
```

The first build prints `History: wrote reports/history.jsonl, 1 run.`, and the second `History: read reports/history.jsonl (not changed), 1 run with this one.` Run the append twice and the history still has one line for that run: a run is in a history once.

## Related

- [Autometa Report](../../reference/technical/report.md): every option, the history file, and the panels.
- [Repeat runs](../running/repeat-runs.md) and [Retry failed scenarios](../running/flaky-scenarios.md): what the history shows about a scenario that fails now and then.
