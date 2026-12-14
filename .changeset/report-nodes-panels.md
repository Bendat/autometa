---
"@autometa/report": minor
---

The report has panels, and group and module pages have tabs. A panel adds a tab at one of four levels (`run`: a tab of the header at `#/x/<id>`; `node`: a group or module page; `feature`; `scenario`). A panel module's default export is `{ apiVersion: 1, register(api) { ... } }`, and `api.registerPanel({ id, level, title, when, badge, render, order })`, `api.registerExchangeNote(note)` (a line under an HTTP exchange), `api.h` and `api.hooks` are what it is handed; the types (`PanelModule`, `PanelApi`, `PanelDefinition`, `PanelContext`, `PanelHooks` and the rest) and `PANEL_API_VERSION` are exported. A module that declares an API version the report does not offer, none, or no `register` is refused with a message that says why (the new AM3411).

Panel modules are named in the config, `reporting.report.panels` (paths relative to the config's folder, an environment's list replacing the default's), or with `autometa-report --panel <file...>` and `buildReport({ panels })`. Each is bundled with esbuild (a `.ts`, `.tsx`, `.js`, `.mjs` or `.jsx` module with what it imports, for a browser) and embedded in the report, which stays one file that fetches nothing; a module that cannot be built is the new AM3410. `readReportSettings` returns the config's accent and panels (`readReportAccent` still returns the accent), and `readPanels` bundles modules. A panel is given the redacted model. A panel that throws while it draws, a `when` that throws and a note that throws show a quiet card in their own tab and change nothing else. The card is the new AM3412: it names the panel, the module that registered it and what it was drawn for (the run, a group or module, a feature, a scenario), with the message and the stack behind a disclosure.

The Coverage tab is now a panel registered through the same API, at `#/x/coverage` (`#/coverage` still opens it). A group or module page gets a Coverage tab too: coverage documents do not say which scenario called which operation, so it shows what they do say about the node, the calls its scenarios made that the spec does not describe.

Group and module pages show the breadcrumb with links to the parents, and the owner when a project file declares one on a node (`owner`, inherited down the tree). The structure still comes from `--project` (`autometa list --json --groups --modules --features`, or a run manifest); the Messages stream does not carry it.

`@autometa/report` now depends on `esbuild`.
