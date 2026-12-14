# Autometa documentation site

The site at <https://bendat.github.io/autometa/> is built with [Docusaurus 3](https://docusaurus.io/). It is a
pnpm workspace package, `@autometa/documentation`, so everything runs from the repository root with the pnpm
version and Node version the repository pins (`packageManager` and `volta` in the root `package.json`).

## Install

```bash
pnpm install
```

## Write and preview

```bash
pnpm docs:start
```

This starts a development server with live reload. Search is built only into a production build, so the search
box does nothing here; use the build below to try it.

## Build and check

```bash
pnpm --filter @autometa/documentation build:docs
pnpm --filter @autometa/documentation serve
```

The build writes `documentation/website/build` and fails on a broken link, a broken anchor or a Markdown or MDX
error. CI runs it on every pull request, so a page that links to something that does not exist is caught before
it merges. `serve` serves the built site, with search, at <http://localhost:3000/autometa/>.

## Where things are

| Path | What it holds |
| --- | --- |
| `docs/` | The pages, in one folder per part: `guide/`, `how-to/`, `reference/` (`api/` and `technical/`), `concepts/` and `migrating/`. |
| `sidebars.js` | The sidebars. Every page is listed by hand; a new page is not on the site's menus until it is added here. |
| `redirects.js` | Every address the site has served and the page that replaced it. |
| `CONTRIBUTING.md` | How to write a page: the five parts, the templates, style, snippets and the checks. |
| `src/pages/` | Pages that are not documentation, such as the home page. |
| `src/css/custom.css` | The theme: colour tokens, type, code blocks, tables, tabs, navigation. |
| `src/css/fonts/` | Inter (variable, one `woff2`, SIL Open Font License) and its licence. |
| `src/components/` | The code themes (`prism/`), the error-codes filter box, the home page's copy button. |
| `src/theme/` | Swizzled theme components: the admonition, and the wrapper that adds the error-codes filter. |
| `static/` | Files served as they are, such as `img/` (the logo, favicons and social card come from the brand kit). |
| `docusaurus.config.js` | Site address, search, code highlighting, navigation. |

## Look and feel

The site is the report's sibling: calm and neutral, one accent (the brand indigo) for where you are and what you
can click, no shadows. The colours are tokens at the top of `src/css/custom.css` (`--am-page`, `--am-sunken`,
`--am-text`, `--am-muted`, `--am-line`, `--am-accent`), light and dark, and the code themes in
`src/components/prism` use five colours each. Amber (the tick in the logo) is never used in the page itself.
Colour mode follows the system and has a switch.

What a page can use, with examples:

**Code blocks.** A block that is a file carries its path as a title. Lines a section adds are highlighted with
`{4-6}`, and only for that. Commands are `bash` and carry no `$`; what the terminal prints is `text` with the
title `Output`, which also gives the block a rule on its left edge. Tabs in code render two columns wide, but
write spaces.

````md
```ts title="src/suite.ts" {4-6}
import { defineSuite, slot } from "@autometa/autometa";

export const root = defineSuite({
  state: { total: slot<number>() },
});
```

```bash
pnpm exec autometa run --standalone
```

```text title="Output"
Feature: Ordering at the till
  ✓ Scenario: A customer orders an espresso (1 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 5 ms
```
````

**Tabs.** A choice that a reader makes once, such as the host (Standalone, Vitest, Jest, Playwright) or the package
manager (pnpm, npm, yarn), uses the same `groupId` on every page, so the choice is remembered. Put the first
choice first.

````md
import Tabs from "@theme/Tabs";
import TabItem from "@theme/TabItem";

<Tabs groupId="pm">
  <TabItem value="pnpm" label="pnpm">

```bash
pnpm add -D @autometa/autometa
```

  </TabItem>
  <TabItem value="npm" label="npm">

```bash
npm install -D @autometa/autometa
```

  </TabItem>
</Tabs>
````

**Admonitions.** There are two kinds: a note (an aside) and a caution (something that loses data, leaks a secret
or fails CI). Neither has a fill or an icon. Use at most one per screen; a page with nothing to warn about has none.
`:::tip` and `:::info` render as a note, and `:::warning` and `:::danger` as a caution, but write the two real ones.

```md
:::note
A note is a short aside: something worth knowing, not something to do.
:::

:::caution Keep secrets out of the repository
Read tokens from the environment. A token written into a feature file ends up in every report.
:::
```

**Disclosure.** Detail a reader may not need (long option tables, whole JSON documents, "coming from" notes for
v0, cucumber-js and Karate) is closed by default in a `<details>`:

```md
<details>
<summary>Coming from cucumber-js</summary>

Where cucumber-js has one global World, a node's steps see the state its parents declared.

</details>
```

**Error codes.** The page at `.../error-codes` gets a filter box above its code index: type the start of a code
(`AM25`) or a word a section uses (`quarantine`). It only hides rows of the index, so every anchor stays.

**Home page.** `src/pages/index.js` holds the three panes (a feature, its steps, the output). They are written
out there for now; when the guide's example project exists they are taken from it.

## Addresses

The current docs are served at `/autometa/docs/...` with no version in the path. Every diagnostic Autometa prints
links to `https://bendat.github.io/autometa/docs/reference/error-codes`, and those strings are frozen into each
release, so a page that a package links to must keep its address (or gain a redirect).

A page's address is its `slug` front matter, not its file name, so renaming or moving a file does not move the
page. When you change a slug, add the old address to `redirects.js`. `scripts/doc-addresses.spec.ts` fails when
a package prints an address that is neither a page nor a redirect.

Code blocks in `gherkin`, `bash`, `json`, `yaml` and `diff` are highlighted; add a language to
`prism.additionalLanguages` in `docusaurus.config.js` before using another one.

## Deploying

A push to `main` runs the `Deploy Docs` workflow, which builds the site and publishes it to GitHub Pages. Do not
run a deploy by hand.
