#!/usr/bin/env node
// Repair npm dist-tags for the published workspace packages.
//
// For every non-private workspace package this script looks up the versions
// published to the registry and points the prerelease dist-tag (default `rc`)
// at the highest published version for that prerelease id. Optionally it can
// also point `latest` back at the highest stable version.
//
// It is a dry run unless `--apply` is passed. Registry reads are anonymous;
// writes go through `npm dist-tag add` and need a token with write access.
//
// Usage:
//   node scripts/repair-dist-tags.mjs [--dry-run | --apply] [--tag rc]
//     [--packages @autometa/cli,@autometa/autometa] [--latest keep|highest-stable]
//     [--registry https://registry.npmjs.org]

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const USAGE = `Usage: node scripts/repair-dist-tags.mjs [options]

Options:
  --dry-run                 Report what would change (default).
  --apply                   Run \`npm dist-tag add\` for every planned update.
  --tag <name>              Prerelease dist-tag and prerelease id (default: rc).
  --packages <a,b>          Only consider these package names.
  --latest <mode>           keep (default) or highest-stable.
  --registry <url>          Registry to read from and write to
                            (default: https://registry.npmjs.org).
  -h, --help                Show this help.
`;

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

function fail(message) {
  console.error(`error: ${message}\n`);
  console.error(USAGE);
  process.exit(2);
}

function parseArgs(argv) {
  const options = {
    apply: false,
    dryRun: false,
    tag: "rc",
    packages: [],
    latest: "keep",
    registry: "https://registry.npmjs.org",
  };

  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    const eq = raw.indexOf("=");
    const flag = raw.startsWith("--") && eq !== -1 ? raw.slice(0, eq) : raw;
    const inline = raw.startsWith("--") && eq !== -1 ? raw.slice(eq + 1) : undefined;
    const value = () => {
      if (inline !== undefined) return inline;
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) fail(`${flag} needs a value`);
      return next;
    };

    switch (flag) {
      case "--apply":
        options.apply = true;
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      case "--tag":
        options.tag = value().trim();
        break;
      case "--packages":
        options.packages = value()
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean);
        break;
      case "--latest":
        options.latest = value().trim();
        break;
      case "--registry":
        options.registry = value().trim().replace(/\/+$/, "");
        break;
      case "-h":
      case "--help":
        console.log(USAGE);
        process.exit(0);
        break;
      default:
        fail(`unknown argument: ${raw}`);
    }
  }

  if (options.apply && options.dryRun) fail("--apply and --dry-run are mutually exclusive");
  if (!/^[a-z][a-z0-9-]*$/i.test(options.tag)) fail(`invalid --tag: ${options.tag}`);
  if (options.tag === "latest") fail("--tag must be a prerelease id such as rc, not latest");
  if (!["keep", "highest-stable"].includes(options.latest)) {
    fail(`invalid --latest mode: ${options.latest} (expected keep or highest-stable)`);
  }
  if (!/^https?:\/\//.test(options.registry)) fail(`invalid --registry: ${options.registry}`);

  return options;
}

// ---------------------------------------------------------------------------
// Semver (just enough for ordering published versions)
// ---------------------------------------------------------------------------

const SEMVER =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-.]+)?$/;

function parseVersion(version) {
  const match = SEMVER.exec(version);
  if (!match) return undefined;
  return {
    raw: version,
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

function compareIdentifiers(a, b) {
  const aNumeric = /^\d+$/.test(a);
  const bNumeric = /^\d+$/.test(b);
  if (aNumeric && bNumeric) return Number(a) - Number(b);
  // Numeric identifiers always have lower precedence than alphanumeric ones.
  if (aNumeric) return -1;
  if (bNumeric) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareVersions(a, b) {
  for (const key of ["major", "minor", "patch"]) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  // A release has higher precedence than any of its prereleases.
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return b.prerelease.length - a.prerelease.length;
  }
  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < length; i++) {
    if (a.prerelease[i] === undefined) return -1;
    if (b.prerelease[i] === undefined) return 1;
    const result = compareIdentifiers(a.prerelease[i], b.prerelease[i]);
    if (result !== 0) return result;
  }
  return 0;
}

function highest(versions) {
  return versions.reduce((best, v) => (best && compareVersions(best, v) >= 0 ? best : v), undefined);
}

// ---------------------------------------------------------------------------
// Workspace discovery
// ---------------------------------------------------------------------------

function readWorkspaceGlobs() {
  const file = path.join(root, "pnpm-workspace.yaml");
  const globs = [];
  let inPackages = false;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (inPackages && /^\S/.test(line)) break;
    const item = inPackages && /^\s*-\s*["']?([^"'#]+?)["']?\s*(?:#.*)?$/.exec(line);
    if (item) globs.push(item[1]);
  }
  if (globs.length === 0) throw new Error("no package globs found in pnpm-workspace.yaml");
  return globs;
}

// Supports the shapes pnpm-workspace.yaml uses here: `dir/*` and literal paths.
function expandGlob(pattern) {
  if (pattern.startsWith("!")) return [];
  if (pattern.endsWith("/*")) {
    const base = path.join(root, pattern.slice(0, -2));
    if (!fs.existsSync(base)) return [];
    return fs
      .readdirSync(base, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(base, entry.name));
  }
  if (pattern.includes("*")) throw new Error(`unsupported workspace glob: ${pattern}`);
  return [path.join(root, pattern)];
}

function discoverPackages() {
  const seen = new Map();
  for (const dir of readWorkspaceGlobs().flatMap(expandGlob)) {
    const manifest = path.join(dir, "package.json");
    if (!fs.existsSync(manifest)) continue;
    const pkg = JSON.parse(fs.readFileSync(manifest, "utf8"));
    if (!pkg.name || pkg.private === true) continue;
    seen.set(pkg.name, { name: pkg.name, localVersion: pkg.version });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

async function fetchPackument(registry, name) {
  // Scoped names keep the leading @ but the slash must be encoded: @scope%2fname.
  const url = `${registry}/${encodeURIComponent(name).replace(/^%40/, "@")}`;
  const response = await fetch(url, {
    headers: { accept: "application/vnd.npm.install-v1+json" },
  });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`GET ${url} -> ${response.status} ${response.statusText}`);
  const body = await response.json();
  return {
    versions: Object.keys(body.versions ?? {}),
    distTags: body["dist-tags"] ?? {},
  };
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

function planPrereleaseTag(name, packument, tag) {
  const current = packument.distTags[tag];
  const candidates = packument.versions
    .map(parseVersion)
    .filter((v) => v && v.prerelease[0] === tag);
  const target = highest(candidates);

  if (!target) return { name, tag, current, target: undefined, action: "no-matching-version" };
  if (current === target.raw) return { name, tag, current, target: target.raw, action: "ok" };

  // Never move a tag backwards (for example if it was pointed at something newer by hand).
  const currentParsed = current ? parseVersion(current) : undefined;
  if (currentParsed && compareVersions(currentParsed, target) > 0) {
    return { name, tag, current, target: target.raw, action: "skip-newer" };
  }
  return { name, tag, current, target: target.raw, action: "update" };
}

function planLatestTag(name, packument) {
  const current = packument.distTags.latest;
  const target = highest(
    packument.versions.map(parseVersion).filter((v) => v && v.prerelease.length === 0)
  );
  if (!target) return { name, tag: "latest", current, target: undefined, action: "no-stable-version" };
  if (current === target.raw) return { name, tag: "latest", current, target: target.raw, action: "ok" };
  return { name, tag: "latest", current, target: target.raw, action: "update" };
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

const BASE_COLUMNS = ["package", "tag", "current", "target", "action"];

// The result column only carries information when tags were actually written.
function columnsFor(rows) {
  return rows.some((row) => row.result) ? [...BASE_COLUMNS, "result"] : BASE_COLUMNS;
}

function toCells(row, columns) {
  const cells = [row.name, row.tag, row.current ?? "-", row.target ?? "-", row.action, row.result ?? ""];
  return cells.slice(0, columns.length);
}

function textTable(rows) {
  const COLUMNS = columnsFor(rows);
  const cells = rows.map((row) => toCells(row, COLUMNS));
  const widths = COLUMNS.map((header, i) =>
    Math.max(header.length, ...cells.map((line) => line[i].length))
  );
  const format = (line) => line.map((cell, i) => cell.padEnd(widths[i])).join("  ").trimEnd();
  return [format(COLUMNS), format(widths.map((w) => "-".repeat(w))), ...cells.map(format)].join("\n");
}

function markdownTable(rows) {
  const COLUMNS = columnsFor(rows);
  // Backslash-escape backslashes and anything that would break or format a table cell.
  const escape = (cell) => (cell === "" ? " " : cell.replace(/[\\|`*_<>[\]]/g, "\\$&"));
  return [
    `| ${COLUMNS.join(" | ")} |`,
    `| ${COLUMNS.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${toCells(row, COLUMNS).map(escape).join(" | ")} |`),
  ].join("\n");
}

function writeStepSummary(markdown) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) fs.appendFileSync(file, `${markdown}\n`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function addDistTag(registry, name, version, tag) {
  const result = spawnSync(
    "npm",
    ["dist-tag", "add", `${name}@${version}`, tag, "--registry", `${registry}/`],
    { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", shell: process.platform === "win32" }
  );
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  return { ok: result.status === 0, output: output || String(result.error ?? "") };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const mode = options.apply ? "apply" : "dry-run";

  let packages = discoverPackages();
  if (options.packages.length > 0) {
    const known = new Set(packages.map((pkg) => pkg.name));
    const unknown = options.packages.filter((name) => !known.has(name));
    if (unknown.length > 0) {
      fail(`not a publishable workspace package: ${unknown.join(", ")}`);
    }
    const wanted = new Set(options.packages);
    packages = packages.filter((pkg) => wanted.has(pkg.name));
  }

  console.log(
    `Mode: ${mode} | tag: ${options.tag} | latest: ${options.latest} | ` +
      `registry: ${options.registry} | packages: ${packages.length}\n`
  );

  const rows = [];
  let errors = 0;
  for (const pkg of packages) {
    let packument;
    try {
      packument = await fetchPackument(options.registry, pkg.name);
    } catch (error) {
      errors++;
      rows.push({ name: pkg.name, tag: options.tag, action: "error", result: error.message });
      continue;
    }
    if (!packument) {
      rows.push({ name: pkg.name, tag: options.tag, action: "skip-unpublished" });
      continue;
    }
    rows.push(planPrereleaseTag(pkg.name, packument, options.tag));
    if (options.latest === "highest-stable") rows.push(planLatestTag(pkg.name, packument));
  }

  const updates = rows.filter((row) => row.action === "update");
  let failures = 0;
  if (options.apply) {
    for (const row of updates) {
      const { ok, output } = addDistTag(options.registry, row.name, row.target, row.tag);
      row.result = ok ? "applied" : "failed";
      if (!ok) {
        failures++;
        console.error(`npm dist-tag add ${row.name}@${row.target} ${row.tag} failed:\n${output}\n`);
      }
    }
  }

  const counts = rows.reduce((acc, row) => ({ ...acc, [row.action]: (acc[row.action] ?? 0) + 1 }), {});
  const countText = Object.entries(counts)
    .map(([action, count]) => `${action}: ${count}`)
    .join(", ");
  const outcome = options.apply
    ? `${updates.length - failures} applied, ${failures} failed`
    : `${updates.length} update(s) planned; re-run with --apply to write them`;

  console.log(textTable(rows));
  console.log(`\nSummary: ${countText}`);
  console.log(outcome);
  if (errors > 0) console.error(`${errors} package(s) could not be read from the registry.`);

  writeStepSummary(
    [
      `### npm dist-tag repair (${mode})`,
      "",
      `Tag \`${options.tag}\`, latest mode \`${options.latest}\`, ${packages.length} package(s).`,
      "",
      markdownTable(rows),
      "",
      `**Summary:** ${countText}. ${outcome}.`,
      "",
    ].join("\n")
  );

  if (failures > 0 || errors > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
