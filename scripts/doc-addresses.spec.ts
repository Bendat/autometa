/**
 * Keeps the address of every docs page true.
 *
 * Packages print addresses of the docs site (`DiagnosticError.docs` and the READMEs), and those strings are
 * frozen into each release. So an address a package prints must be a page of the site, or a redirect to one,
 * and an address with a `#anchor` must name a heading that exists. The pages come from the `slug` of each
 * file under `documentation/website/docs`, the redirects from `documentation/website/redirects.js`, and the
 * sidebars from `documentation/website/sidebars.js`: the same files the site is built from.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { PERF_STAGED } from "./perf-staged";

const require = createRequire(import.meta.url);
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const siteDir = join(repoRoot, "documentation", "website");
const docsDir = join(siteDir, "docs");

const { docsRedirects } = require(join(siteDir, "redirects.js")) as {
  docsRedirects: () => { from: string[]; to: string }[];
};
const sidebars = require(join(siteDir, "sidebars.js")) as Record<string, unknown[]>;

const SITE = "https://bendat.github.io/autometa";

interface Page {
  readonly file: string;
  readonly id: string;
  readonly address: string;
  readonly anchors: ReadonlySet<string>;
}

function* walk(dir: string, accept: (name: string) => boolean, skip: ReadonlySet<string>): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full, accept, skip);
    else if (accept(name)) yield full;
  }
}

/** The anchor Docusaurus gives a heading: lower case, punctuation dropped, spaces to hyphens, repeats numbered. */
function anchorsOf(markdown: string): Set<string> {
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence) continue;
    const heading = /^#{1,6}\s+(.+?)\s*$/.exec(line);
    if (!heading) continue;
    const explicit = /\{#([A-Za-z0-9_-]+)\}\s*$/.exec(heading[1] as string);
    if (explicit) {
      anchors.add(explicit[1] as string);
      continue;
    }
    const text = (heading[1] as string)
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[`*_]/g, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
      .replace(/ /g, "-");
    const count = seen.get(text) ?? 0;
    seen.set(text, count + 1);
    anchors.add(count === 0 ? text : `${text}-${count}`);
  }
  return anchors;
}

function readPages(): Page[] {
  return [...walk(docsDir, (name) => /\.mdx?$/.test(name), new Set())].map((file) => {
    const text = readFileSync(file, "utf8");
    const id = relative(docsDir, file).split(sep).join("/").replace(/\.mdx?$/, "");
    const slug = /^---\r?\n[\s\S]*?^slug:\s*(\S+)\s*$[\s\S]*?^---/m.exec(text)?.[1];
    return { file, id, address: `/docs${slug ?? `/${id}`}`, anchors: anchorsOf(text) };
  });
}

const pages = readPages();
const pageByAddress = new Map(pages.map((page) => [page.address, page]));
const redirects = docsRedirects();
const redirectFroms = new Set(redirects.flatMap((redirect) => redirect.from));

function sidebarIds(items: readonly unknown[]): string[] {
  return items.flatMap((item) => {
    if (typeof item === "string") return [item];
    const entry = item as { type?: string; id?: string; items?: unknown[] };
    if (entry.type === "category") return sidebarIds(entry.items ?? []);
    return entry.id ? [entry.id] : [];
  });
}

describe("docs pages", () => {
  it("gives every page its own address", () => {
    const addresses = pages.map((page) => page.address);
    const repeated = addresses.filter((address, index) => addresses.indexOf(address) !== index);
    expect(repeated).toEqual([]);
  });

  it("lists every page on a sidebar, once", () => {
    const listed = Object.values(sidebars).flatMap((items) => sidebarIds(items));
    const repeated = listed.filter((id, index) => listed.indexOf(id) !== index);
    expect(repeated, "pages listed on two sidebars, or twice").toEqual([]);
    const unlisted = pages.map((page) => page.id).filter((id) => !listed.includes(id));
    expect(unlisted, "pages on no sidebar").toEqual([]);
    const missing = listed.filter((id) => !pages.some((page) => page.id === id));
    expect(missing, "sidebar entries with no page").toEqual([]);
  });

  it("gives every page a title, a description and a slug", () => {
    const incomplete = pages
      .filter((page) => {
        const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(page.file, "utf8"))?.[1] ?? "";
        return !/^title:/m.test(front) || !/^description:/m.test(front) || !/^slug:/m.test(front);
      })
      .map((page) => page.id);
    expect(incomplete).toEqual([]);
  });
});

describe("docs redirects", () => {
  it("send every old address to a page that exists", () => {
    const dangling = redirects.filter((redirect) => !pageByAddress.has(redirect.to)).map((redirect) => redirect.to);
    expect(dangling).toEqual([]);
  });

  it("sends the installation page, which the host pages replaced, to the quick start", () => {
    const quickStart = redirects.find((redirect) => redirect.to === "/docs/guide/quick-start");
    expect(quickStart?.from).toEqual(expect.arrayContaining(["/docs/guide/installation", "/docs/getting-started/installation"]));
  });

  it("do not shadow a page", () => {
    expect([...redirectFroms].filter((from) => pageByAddress.has(from))).toEqual([]);
  });

  it("do not send one address two ways", () => {
    const froms = redirects.flatMap((redirect) => redirect.from);
    expect(froms.filter((from, index) => froms.indexOf(from) !== index)).toEqual([]);
  });
});

/** Addresses of the site written in a package or the root README: source, doc comments, tests and READMEs. */
function printedAddresses(): { where: string; address: string }[] {
  const skip = new Set(["node_modules", "dist", "build", "coverage", ".turbo", ".conformance", "CHANGELOG.md"]);
  const files = [
    ...walk(join(repoRoot, "packages"), (name) => /\.(?:[cm]?[jt]sx?|md)$/.test(name), skip),
    join(repoRoot, "README.md"),
  ];
  const found: { where: string; address: string }[] = [];
  for (const file of files) {
    const where = relative(repoRoot, file).split(sep).join("/");
    readFileSync(file, "utf8").split(/\r?\n/).forEach((line, index) => {
      for (const match of line.matchAll(/https?:\/\/(?:[a-z0-9-]+\.)+[a-z]+(?:\/autometa)?\/docs[^\s)"'`<>\]]*/g)) {
        found.push({ where: `${where}:${index + 1}`, address: match[0].replace(/[.,;:]+$/, "") });
      }
    });
  }
  return found;
}

describe("addresses that packages print", () => {
  const printed = printedAddresses();

  it("finds the addresses it is meant to check", () => {
    expect(printed.length).toBeGreaterThan(20);
  });

  it("are all on the site's own host", () => {
    const foreign = printed.filter(({ address }) => !address.startsWith(`${SITE}/docs`));
    expect(foreign.map(({ where, address }) => `${where} ${address}`)).toEqual([]);
  });

  it("are each a page or a redirect, and name a heading that exists", () => {
    const problems: string[] = [];
    for (const { where, address } of printed) {
      if (!address.startsWith(`${SITE}/docs`)) continue;
      const [path = "", hash] = address.slice(SITE.length).split("#");
      const normal = path.replace(/\/$/, "") || "/";
      const page = pageByAddress.get(normal);
      if (!page && !redirectFroms.has(normal)) {
        problems.push(`${where}: ${address} is neither a page nor a redirect`);
      } else if (hash && !page) {
        problems.push(`${where}: ${address} has an anchor, but the address is a redirect and drops it`);
      } else if (hash && page && !page.anchors.has(hash)) {
        // A perf heading is staged, not missing (D-227): the command PR writes it.
        if (!PERF_STAGED.has(`${page.id}#${hash}`)) problems.push(`${where}: ${address} names no heading of ${page.id}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("do not move the error-code registry", () => {
    expect(pageByAddress.get("/docs/reference/error-codes")?.id).toBe("reference/technical/error-codes");
  });
});
