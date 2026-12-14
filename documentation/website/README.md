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
| `docs/` | The pages. Folders become sidebar sections (`sidebars.js`). |
| `src/pages/` | Pages that are not documentation, such as the home page. |
| `src/css/custom.css` | Site-wide styles. |
| `static/` | Files served as they are, such as `img/`. |
| `docusaurus.config.js` | Site address, search, code highlighting, navigation. |

## Addresses

The current docs are served at `/autometa/docs/...` with no version in the path. Every diagnostic Autometa prints
links to `https://bendat.github.io/autometa/docs/reference/error-codes`, and those strings are frozen into each
release, so a page that a package links to must keep its address (or gain a redirect).

Code blocks in `gherkin`, `bash`, `json`, `yaml` and `diff` are highlighted; add a language to
`prism.additionalLanguages` in `docusaurus.config.js` before using another one.

## Deploying

A push to `main` runs the `Deploy Docs` workflow, which builds the site and publishes it to GitHub Pages. Do not
run a deploy by hand.
