# Writing the docs

This page is for people who add or change a page of the Autometa docs site. [README.md](./README.md) says how
to build and preview the site; this page says what a page is, how it is written and what keeps it true.

## The five parts

Every page belongs to exactly one part. Each part answers one kind of question.

| Part | Folder | The reader's question | Shape | Order |
| --- | --- | --- | --- | --- |
| **Guide** | `docs/guide/` | "How do I build a suite?" | One project, chapters read in order, each ending with something that runs | Linear, with next and previous links |
| **How-to** | `docs/how-to/` | "How do I do X?" | One task per page, starting from a working suite and ending when the task is done | Grouped by area, read in any order |
| **API reference** | `docs/reference/api/` | "What does this function take and return?" | What you import: one topic per page, with signatures, options and errors | By what you import |
| **Technical reference** | `docs/reference/technical/` | "What exactly does the tool do?" | What you run and read: commands, configuration, files, codes and formats | By artefact |
| **Concepts** | `docs/concepts/` | "Why does it behave like this?" | Explanations with diagrams, no tasks and no signatures | A few pages |

`docs/migrating/` holds the pages for readers who come from Autometa v0, cucumber-js, Cucumber-JVM or Karate. It
sits at the end of the How-to sidebar.

The two references are separate on purpose. The API reference is open beside the editor while someone writes
steps. The technical reference is opened from a terminal, a CI log or a script, for an option, an exit code or a
line of `run.ndjson`. A page that mixes them grows until nobody can find anything on it.

A behaviour is stated once, in the technical reference. A how-to shows the task and links to it.

## Adding or moving a page

1. Put the file in the folder of its part. Give it front matter:

   ```yaml
   ---
   title: "Retry failed scenarios"
   sidebar_label: "Retry failed scenarios"
   description: "Retry a scenario that fails now and then, and see each attempt in the output."
   slug: /how-to/running/flaky-scenarios
   ---
   ```

   `description` is one sentence. It is used by search and by link previews. `slug` is the page's address
   under `/docs`: it normally matches the folder path, and it does not change when you retitle the page or move
   the file.
2. List the page in `sidebars.js`. Every page is listed by hand; a page that is not listed is not on the menus.
3. Link to other pages with relative `.md` paths (`../reference/api/suite-tree-api.md#nodes`), so a move is
   caught by the build.
4. If you change a slug, or delete a page, add the old address to `redirects.js` so it still lands somewhere.
   Packages print addresses of this site (error codes above all), and those strings are frozen into each
   release. The error-code page stays at `/docs/reference/error-codes`.
5. If a test reads the page (see below), change the test in the same pull request.

## Voice and style

- Second person, present tense, active: "You declare a slot", not "a slot can be declared".
- A page's first sentence says what the page is for. No "In this guide we will".
- Plain words. No "simply", "just", "easy", "powerful" or "seamless". British spelling, as the docs and the
  report already use (colour, behaviour).
- Terms do not vary: the world, node, root, group, module, host, standalone runtime, fixture, slot, step pack,
  diagnostic, failure, attempt, outcome, run. "Runner" is only for Vitest, Jest and Playwright's own; Autometa's
  word is host.
- No process words in a page: no slice, phase, RC, D-nn, Q-nn, "today", "for now", "not yet" or "coming". What a
  thing does not do goes in a **Limits** section at the end of its reference page, stated without a date.
- v0 is named only under Migrating and in "Coming from" blocks.
- Commands are `pnpm exec autometa ...`, with npm and yarn in tabs on install pages only. Never `npx autometa`:
  that name is another package.
- No version numbers in prose. The site shows the version once, in the navbar.

## Page templates

| Kind | Sections, in order |
| --- | --- |
| **Guide chapter** | What you will have at the end (one sentence) · the steps, each with a file block and one paragraph of why · Run it (command and real output) · What you have now · Next. No reference tables; link instead. |
| **How-to** | The task in one sentence · Before you start (what must already exist) · numbered steps · Check it worked (command and output) · Related. One task per page: a variant gets a tab, a second task gets a page. |
| **API reference** | One-line description · Import · Signature · Parameters or options (table) · Returns · Errors (codes, linked) · Example (one, complete) · Limits · See also. |
| **Technical reference** | What it is, in one sentence · Synopsis or shape · every option, key or field in a table (name, type, default, meaning) · Exit codes or errors · Examples · Limits. Complete over readable: this is where exhaustive lives. |
| **Concept** | The question it answers · the explanation, with one diagram where order or containment matters (Mermaid) · A worked example · Where this shows up (links to reference). No steps to follow. |

## Code snippets

- **Gherkin states behaviour in business language.** No routes, verbs, status codes, header names or JSON in
  step text. Technical detail lives in the config, the mapping and the steps. The one exception is the technical
  HTTP steps page, which says at its top that these steps are for suites that want the route in the text.
- A file block has `title="<path from the project root>"` and its imports, so a reader can paste it.
- Imports follow what a project installs: `@autometa/autometa` (HTTP included) and its taught subpaths
  (`/config`, `/env`, `/events`, `/openapi`, `/gherkin`, `/http/steps`), the project's own `#groups/*` alias, and the host
  package. `/http` and `/http/runner` exist but are not taught: there is one door for HTTP, the root.
  `scripts/doc-imports.spec.ts` holds the list of allowed specifiers and fails on any other `@autometa/*`
  specifier in a page outside "For tool authors" and Migrating. If the package name changes again, that list and
  one rewrite are the whole change.
- At most about 40 lines in a block; show a longer file by region.
- Output is real output, captured by a test, not typed.
- Indent with spaces, never tabs: a browser draws a tab eight columns wide. `scripts/doc-imports.spec.ts` fails on
  a tab character in any page.
- Names: the café throughout the Guide, and wherever a how-to needs a domain (`orders`, `loyalty`, `{drink}`,
  Maya). No `foo`, no `MyWorld`.
- One language per block; TypeScript only (no JavaScript variants), ESM.

## How the docs stay true

| Check | Catches |
| --- | --- |
| `pnpm --filter @autometa/documentation build:docs`, run by CI on every pull request, with broken links and anchors set to throw | A link to a page or heading that does not exist, and Markdown or MDX that does not compile |
| `scripts/error-codes.spec.ts` | An error code with no entry on the registry page, and an entry with no code |
| `scripts/exports.spec.ts` | An `internal` import in the docs or the examples, and an unpinned subpath |
| `scripts/doc-addresses.spec.ts` | An address a package prints that is not a page or a redirect, an anchor that names no heading, a page on no sidebar, a repeated slug, a redirect to nothing, and a page without a title, description and slug |
| `scripts/doc-snippets.spec.ts` | A block of the guide, of the landing page (`src/components/landing/panes.mdx`) or of a how-to in `CHECKED_PAGES` that differs from the file or region of an example it names, and a region the guide names that the example no longer has |
| `scripts/doc-guide.spec.ts` | A guide chapter that is off the sidebar, lacks a section of the template, does not link the next chapter, omits the output of a command the example records for it, or uses a process word |
| `examples/cafe-guide/integration/outputs.test.ts` | Output a guide block shows that the command no longer prints |
| `scripts/doc-imports.spec.ts` | An import in a snippet from a package that users are told not to import, and a tab character in a page |
| `scripts/source-maps.spec.ts` (needs the packages built) | A built package whose source maps name a different line than the one a function, class or constant is declared on, which makes a `Step definition file:line` or a stack frame in the output point at a neighbouring line |
| Page-reading tests, in the packages named below | A page whose example no longer runs, or prints something else |

Thirteen tests read a page and run what it shows. If you move or rename one of these pages, or a heading in it,
change the test in the same pull request.

| Page | Read by |
| --- | --- |
| `reference/technical/quarantine.md` | `packages/cli/src/commands/quarantine.docs.test.ts` |
| `reference/technical/statuses.md` | `packages/cli/src/commands/run.statuses.docs.test.ts` |
| `reference/technical/terminal-output.md` | `packages/messages/src/terminal/__tests__/docs-output.test.ts`, `packages/playwright-loader/src/__tests__/reporter.test.ts` |
| `reference/api/openapi.md`, `how-to/http-and-apis/openapi.md` | `packages/openapi/src/__tests__/docs.spec.ts`, `packages/cli/src/commands/generate.docs.test.ts` |
| `guide/authoring.md` | `packages/cli/src/commands/run.logging.docs.test.ts` |
| `how-to/checking/check-your-steps.md` | `packages/cli/src/commands/steps.docs.test.ts`, `packages/cli/src/commands/verify.docs.test.ts` |
| `how-to/checking/verify-your-project.md` | `packages/cli/src/commands/verify.docs.test.ts` |
| `how-to/checking/preflight.md` | `packages/cli/src/preflight/index.docs.test.ts` |
| `how-to/running/playwright-reports.md` | `packages/playwright-loader/src/__tests__/steps.spec.ts`, `packages/playwright-loader/src/__tests__/reporter-run.spec.ts` |
| `reference/api/http-client.md` | `packages/http/src/__test__/recipes/axios-transport.compiles.ts` (the axios recipe compiles) |

## Before you open a pull request

- Build the site: `pnpm --filter @autometa/documentation build:docs`. A broken link or anchor fails it.
- Run the page-reading tests of the pages you touched, and `pnpm exec vitest run scripts`.
- A pull request that changes only docs and examples needs no changeset; say so in its description.
