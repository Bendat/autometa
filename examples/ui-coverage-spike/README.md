# UI coverage spike (THROWAWAY)

Not product code. Proves the design in the notebook's `02-designs/ui-coverage.md` (Q-151): route coverage against a
declared route manifest, and control coverage (interactive elements acted on, by accessible role and name), captured
in the browser, attached to the Messages stream per step, computed into a coverage document, and shown as report panels
through the existing panel API. Nothing in `packages/` changed.

Everything runs on 127.0.0.1: a made-up shop (`src/app/server.ts`), and the browser context aborts any request to
another origin.

## Run it

Node 22, from this folder, after `pnpm install` and `pnpm turbo run build --filter @autometa/cli... --filter @autometa/report...`
at the repo root. The browser is the Chromium headless shell already in Playwright's cache (`UI_SPIKE_CHROMIUM` to point
elsewhere); nothing is downloaded.

```bash
node ../../packages/cli/dist/bin.cjs run --standalone --format messages      # 7 scenarios -> reports/run.ndjson
node tools/compute.ts reports/run.ndjson ui.routes.json reports                # -> fern-and-pot.ui-coverage.{json,md}
node ../../packages/cli/dist/bin.cjs list --json --groups --modules --features > reports/project.json
node ../../packages/report/dist/bin.cjs reports/run.ndjson -p reports/project.json --panel panels/ui-coverage.panel.js --out reports/report.html
node tools/identity-check.ts                                                    # capture's role/name vs getByRole
UI_SPIKE_CAPTURE=off node ../../packages/cli/dist/bin.cjs run --standalone     # the same run without capture
```

## Pieces

| File | What |
|---|---|
| `ui.routes.json` | The declared model: route templates (the UI counterpart of an OpenAPI document). |
| `src/ui-coverage/in-page.ts` | Init script: inventories visible interactive elements on load, route change and each action; records trusted click/fill/check (and select) by role and name; queues in sessionStorage. |
| `src/ui-coverage/recorder.ts` | AfterStep: drains the queue, folds it into one `application/vnd.autometa.ui-observations+json` record per step, attaches it through `@autometa/executor/attach-api` (the HTTP ledger's seam). |
| `tools/compute.ts` | Stream + manifest -> `<model>.ui-coverage.json` with `kind: "ui-routes"`, measures, routes, shared regions, findings. |
| `panels/ui-coverage.panel.js` | Run and group panel "Routes & controls" (from the document); scenario panel "UI" (from the records alone). |
| `evidence/` | The document, its Markdown and two screenshots of the report from the last run. |

## What it showed

- 6 of 8 routes visited; `/help` and `/help/returns` never; `/offers` visited but not declared (finding).
- Controls: 16 of 27 exercised, 14 of 27 as the subject of a When or Then (the rest only in a Given).
- Shared navigation counted per route swamped the gaps (25 of 37 "not exercised" rows were the same 5 nav links);
  counting a shared landmark once fixed it.
- Playwright's `selectOption` dispatches untrusted events: a trusted-only filter misses it.
- The disclosure's hidden checkboxes are counted once shown, never before (as in prior art).
- Identity: 49 of 49 inventoried elements found by `getByRole(role, { name, exact: true })` (simple page; a build
  should use one shared accessible-name computation).
- Cost: scenario time within noise (7 scenarios, 1.4 to 2.1 s with or without); stream 54 KB -> 82 KB, mostly inventory.
- AfterStep attachments land under "After hooks" in the report's step view, not under the step: the recorder needs a
  way to attach to the step itself.
