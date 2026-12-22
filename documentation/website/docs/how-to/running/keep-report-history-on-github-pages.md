---
title: "Keep report history on GitHub Pages"
sidebar_label: "Report history on Pages"
description: "Keep the history and the latest report of a suite on a gh-pages branch, so every run after the first sees the runs before it."
slug: /how-to/running/keep-report-history-on-github-pages
---

# Keep report history on GitHub Pages

The [report](../../reference/technical/report.md) has a History tab, trends and a flaky mark only when it has a history file: one line for each run, kept from run to run. A CI runner starts empty every time, so the file has to be kept somewhere that outlives the run. This page keeps it, and the latest report, on a `gh-pages` branch that GitHub Pages serves. Main adds each run to the history. A pull request reads main's history and changes nothing.

## Before you start

You have a suite that writes its Messages file (`pnpm exec autometa run --standalone --format messages`), `@autometa/report` in the project (`pnpm add -D @autometa/report`), and a repository on GitHub with Actions turned on. The example below is for pnpm; change the install and run lines for your package manager.

## 1. Create the branch once

The publish job pushes to `gh-pages` but does not create it, so make the branch first, with no files in it:

```bash
git switch --orphan gh-pages
git commit --allow-empty -m "chore: start report pages"
git push origin gh-pages
git switch main
```

Then turn Pages on: in the repository's **Settings**, open **Pages**, and choose **Deploy from a branch**, the `gh-pages` branch and the `/ (root)` folder.

## 2. The workflow

Save this as `.github/workflows/report-pages.yml`. It has two jobs. `publish` runs on a push to `main` and on a published release. `pull-request` runs on a pull request, reads the history, builds a report and uploads it as an artifact. Only `publish` has write access to the repository, and the publishes are queued, so two runs never race to push.

```yaml title=".github/workflows/report-pages.yml"
name: Report pages

on:
  push:
    branches: [main]
  release:
    types: [published]
  pull_request:

jobs:
  # A pull request reads main's history and builds its report. It never writes to the history or to the branch.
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
        run: pnpm exec autometa run --standalone --format messages:reports/run.ndjson
        continue-on-error: true # a failing run still gets its report

      - name: Read main's history and build the report
        run: |
          mkdir -p reports
          git fetch --no-tags origin gh-pages:refs/remotes/origin/gh-pages || true
          if git cat-file -e origin/gh-pages:history.jsonl 2>/dev/null; then
            git show origin/gh-pages:history.jsonl > reports/history.jsonl
          fi
          pnpm exec autometa-report reports/run.ndjson --history reports/history.jsonl \
            --title "Cafe suite" \
            --source-url "https://github.com/${{ github.repository }}/blob/{commit}/{path}#L{line}" \
            -o reports/index.html

      - uses: actions/upload-artifact@v4
        with:
          name: report
          path: reports/index.html

  # Main and releases add this run to the history, then publish the latest report at the root of the site.
  publish:
    if: github.event_name != 'pull_request'
    runs-on: ubuntu-latest
    permissions:
      contents: write
    # One publish at a time: two runs must not race to push the branch.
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
        run: pnpm exec autometa run --standalone --format messages:reports/run.ndjson
        continue-on-error: true # the history keeps the failing runs too

      - name: Check out the gh-pages branch
        run: |
          git fetch --no-tags origin gh-pages:refs/remotes/origin/gh-pages
          git worktree add --detach pages origin/gh-pages

      - name: Add this run to the history and build the report
        run: |
          mkdir -p reports
          if [ -f pages/history.jsonl ]; then cp pages/history.jsonl reports/history.jsonl; fi
          pnpm exec autometa-report reports/run.ndjson --history reports/history.jsonl --append --history-limit 500 \
            --title "Cafe suite" \
            --source-url "https://github.com/${{ github.repository }}/blob/{commit}/{path}#L{line}" \
            -o reports/index.html

      - name: Publish the report and the history
        env:
          TAG: ${{ github.event.release.tag_name }}
          SHA: ${{ github.sha }}
        run: |
          cp reports/history.jsonl pages/history.jsonl # only the history file: the lock files stay out
          cp reports/index.html pages/index.html
          if [ -n "$TAG" ]; then
            mkdir -p "pages/releases/$TAG"
            cp reports/index.html "pages/releases/$TAG/index.html"
          fi
          cd pages
          git add -A
          git -c user.name="github-actions[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
            commit -m "chore: publish report for ${SHA:0:7}" || echo "Nothing changed"
          git push origin HEAD:refs/heads/gh-pages
```

After a push to `main` the site has the latest report at `/` and the history at `/history.jsonl`. After a release it also has a copy of the report at `/releases/<tag>/`. A later run can read the history from the site, or from the branch as the workflow does.

## 3. What each event does

| Event | Runs the suite | Adds to the history | Publishes |
| --- | --- | --- | --- |
| Push to `main` | yes | yes (`--append`) | the report at `/`, and the history |
| Published release | yes | yes (`--append`) | the report at `/` and at `/releases/<tag>/`, and the history |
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
| `-o <file>` | Where the HTML goes. The site's root is `index.html` |

`--append` and `--history-limit` need `--history`, or the command stops with [AM3409](../../reference/technical/error-codes.md#am3409).

## Caveats

- **The report is public when the site is.** A report shows scenario names, steps and failure messages. On a public repository anyone can read them. The history file holds only keys and numbers (no names, steps or messages), so it is safe to publish, but the report is not. Pages on a private repository needs a plan that includes it, and a site restricted to your organization is what most teams want.
- **The history grows, bounded by the limit.** Each run adds about 30 bytes for each scenario (1.3 KB for the 48-scenario cafe suite), and `--history-limit 500` keeps the file at 500 runs. The branch also gets one commit for each publish. To keep the branch's own history short you can force-push a single commit each time; that drops the older commits, which you may want to keep.
- **A release of a commit that main has already added adds a second point.** The release run is a different run from the push that merged the commit, so both are in the history. If you release from a commit main has already published, split the build step in two: one with `--append` and `if: github.event_name == 'push'`, and one without `--append` and `if: github.event_name == 'release'`. The release then reads the history, and still publishes its copy under `/releases/`.
- **Every publish rebuilds and commits.** The workflow publishes on every run. Skipping a publish when nothing changed is not built, so each push to `main` adds a commit to `gh-pages`.
- **Only `history.jsonl` is committed.** The report writes lock files (`history.jsonl.lock.1`, and so on) beside the history when two builds append at once. The workflow copies `history.jsonl` alone, so the locks stay out of the branch. Keep them out of any cache too.
- **Until the publish has run, a pull request has no history.** The first pull request says "1 run with this one", and the first publish to `main` starts the history.
- **The Actions cache is the fallback.** The [cache example](../../reference/technical/report.md#history-and-trends) in the report reference works without Pages, but GitHub evicts a cache that has not been used for a week, so this page's branch is the default.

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
- [Repeat runs](./repeat-runs.md) and [Flaky scenarios](./flaky-scenarios.md): what the history shows about a scenario that fails now and then.
