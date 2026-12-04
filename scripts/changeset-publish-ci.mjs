#!/usr/bin/env node
/**
 * Publishes workspace packages from CI.
 *
 * Normal mode: delegates to `changeset publish` (dist-tag `latest`).
 *
 * Pre-release mode (.changeset/pre.json with mode "pre"): every publish is made
 * with `--tag <pre tag>` (e.g. `rc`) so prereleases never touch `latest`.
 *
 * Why not just `changeset publish` in pre mode? @changesets/cli 2.x picks the
 * tag per package: when every version already on npm is a prerelease of the
 * current pre tag, it publishes to `latest` ("there has not been a regular
 * release of it yet"). Only the very first publish of each package therefore
 * lands on `rc`; every later rc moves `latest` and leaves `rc` stale.
 * `changeset publish --tag rc` is not an option either: the CLI refuses a
 * custom tag in pre mode. So in pre mode we publish unpublished versions
 * ourselves, then confirm the dist-tags and tag only what this run published.
 *
 * Usage: node scripts/changeset-publish-ci.mjs [--dry-run]
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const dryRun = process.argv.includes("--dry-run");
const root = process.cwd();

function readPreTag(cwd) {
  const prePath = join(cwd, ".changeset", "pre.json");
  if (!existsSync(prePath)) return null;
  const preState = JSON.parse(readFileSync(prePath, "utf8"));
  if (preState?.mode !== "pre") return null;
  if (typeof preState.tag !== "string" || preState.tag.length === 0) return null;
  return preState.tag;
}

/** Non-private packages under the workspace globs used by this repo. */
function listPublishablePackages(cwd) {
  const found = [];
  const packagesDir = join(cwd, "packages");
  for (const dir of readdirSync(packagesDir).sort()) {
    const manifestPath = join(packagesDir, dir, "package.json");
    if (!existsSync(manifestPath)) continue;
    const pkg = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (pkg.private || !pkg.name || !pkg.version) continue;
    found.push({
      name: pkg.name,
      version: pkg.version,
      dir: resolve(packagesDir, dir),
      repositoryUrl: typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url,
    });
  }
  return found;
}

function npmView(spec, field, { fresh = false } = {}) {
  const args = ["view", spec, field, "--json"];
  // Skip npm's local metadata cache; the registry itself may still lag.
  if (fresh) args.push("--prefer-online");
  const result = spawnSync("npm", args, {
    encoding: "utf8",
    env: process.env,
  });
  const out = (result.stdout || "").trim();
  // `npm view` exits non-zero with E404 for unknown packages/versions.
  if (result.status !== 0 || out.length === 0) return undefined;
  try {
    return JSON.parse(out);
  } catch {
    return undefined;
  }
}

function run(command, args, options = {}) {
  console.log(`$ ${command} ${args.join(" ")}`);
  if (dryRun) return 0;
  const result = spawnSync(command, args, {
    stdio: "inherit",
    env: process.env,
    ...options,
  });
  return result.status ?? 1;
}

/** Reduces a repository URL to `host/owner/name` so equivalent forms compare equal. */
function normaliseRepositoryUrl(url) {
  return String(url)
    .trim()
    .replace(/^git\+/, "")
    .replace(/^(https?|ssh|git):\/\//, "")
    .replace(/^git@([^:]+):/, "$1/")
    .replace(/^[^@/]+@/, "")
    .replace(/\.git$/, "")
    .replace(/\/$/, "")
    .toLowerCase();
}

/**
 * npm rejects a provenance publish (E422) unless package.json's repository.url
 * matches the repository that built it. Check every package before publishing
 * anything, so a missing field fails the run up front instead of package by
 * package after some have already been published.
 */
function checkProvenanceMetadata(packages) {
  const provenance = /^(true|1)$/i.test(process.env.NPM_CONFIG_PROVENANCE ?? "");
  const repository = process.env.GITHUB_REPOSITORY;
  if (!provenance || !repository) return [];
  const server = process.env.GITHUB_SERVER_URL ?? "https://github.com";
  const expected = normaliseRepositoryUrl(`${server}/${repository}`);
  return packages
    .filter((pkg) => !pkg.repositoryUrl || normaliseRepositoryUrl(pkg.repositoryUrl) !== expected)
    .map(
      (pkg) =>
        `${pkg.name}: repository.url is ${JSON.stringify(pkg.repositoryUrl ?? "")}, ` +
        `expected ${server}/${repository} (required for npm provenance)`
    );
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Waits between dist-tag reads; the registry can serve stale metadata for a while after a publish. */
const DIST_TAG_RETRY_DELAYS_MS = [5_000, 10_000, 20_000, 30_000, 30_000, 30_000];

/**
 * Confirms each published version carries `preTag` and that `latest` did not
 * move. Right after a publish the registry often still returns the previous
 * dist-tags, so a mismatch is retried with backoff and only reported once the
 * retries run out. Returns the packages whose dist-tags are still wrong.
 */
function verifyDistTags(published, preTag) {
  let pending = [...published];
  const problems = new Map();
  for (let attempt = 0; pending.length > 0; attempt++) {
    problems.clear();
    for (const pkg of pending) {
      const tags = npmView(pkg.name, "dist-tags", { fresh: true }) ?? {};
      if (tags[preTag] !== pkg.version) {
        problems.set(pkg, `dist-tag ${preTag} is ${tags[preTag]}, expected ${pkg.version}`);
      } else if (pkg.latestBefore !== undefined && tags.latest !== pkg.latestBefore) {
        // A package's very first publish may be assigned `latest` by the registry.
        problems.set(
          pkg,
          `latest moved from ${pkg.latestBefore} to ${tags.latest}; ` +
            `restore with: npm dist-tag add ${pkg.name}@${pkg.latestBefore} latest`
        );
      }
    }
    pending = [...problems.keys()];
    if (pending.length === 0 || attempt >= DIST_TAG_RETRY_DELAYS_MS.length) break;
    const delay = DIST_TAG_RETRY_DELAYS_MS[attempt];
    console.log(`dist-tags not settled for ${pending.length} package(s); checking again in ${delay / 1000}s`);
    sleep(delay);
  }
  for (const [pkg, problem] of problems) console.error(`::error::${pkg.name}: ${problem}`);
  return pending;
}

function gitTagExists(tag) {
  return spawnSync("git", ["rev-parse", "--quiet", "--verify", `refs/tags/${tag}`], { cwd: root }).status === 0;
}

/**
 * Creates an annotated `<name>@<version>` tag for each version this run
 * published, and nothing else. (`changeset tag` would tag every workspace
 * package, including private examples and tooling that are never published.)
 */
function tagPublished(published) {
  let ok = true;
  for (const pkg of published) {
    const tag = `${pkg.name}@${pkg.version}`;
    if (!dryRun && gitTagExists(tag)) {
      console.log(`tag ${tag} already exists`);
      continue;
    }
    if (run("git", ["tag", "-a", tag, "-m", tag], { cwd: root }) !== 0) ok = false;
  }
  return ok;
}

function publishPrerelease(preTag) {
  const packages = listPublishablePackages(root);
  const problems = checkProvenanceMetadata(packages);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`::error::${problem}`);
    console.error("Nothing was published.");
    return 1;
  }
  const published = [];
  const failed = [];

  for (const pkg of packages) {
    if (npmView(`${pkg.name}@${pkg.version}`, "version") === pkg.version) {
      console.log(`skip ${pkg.name}@${pkg.version}: already published`);
      continue;
    }

    const latestBefore = npmView(pkg.name, "dist-tags.latest");
    const status = run(
      "pnpm",
      ["publish", "--tag", preTag, "--access", "public", "--no-git-checks"],
      { cwd: pkg.dir }
    );
    if (status !== 0) {
      failed.push(pkg);
      continue;
    }
    published.push({ ...pkg, latestBefore });
  }

  if (!dryRun && published.length > 0) {
    failed.push(...verifyDistTags(published, preTag));
  }

  if (published.length > 0) {
    // Tag what reached npm, even if its dist-tags still need repairing.
    if (!tagPublished(published)) failed.push({ name: "git tag", version: "" });
  } else if (failed.length === 0) {
    console.log("No unpublished package versions found.");
  }

  if (failed.length > 0) {
    console.error(`::error::Failed: ${failed.map((pkg) => pkg.name).join(", ")}`);
  }

  return failed.length === 0 ? 0 : 1;
}

const preTag = readPreTag(root);

if (preTag) {
  console.log(`Pre-release mode: publishing unpublished versions with --tag ${preTag}`);
  process.exitCode = publishPrerelease(preTag);
} else {
  process.exitCode = run("pnpm", ["changeset", "publish"]);
}
