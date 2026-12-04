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
 * ourselves and let `changeset tag` create the git tags.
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

function npmView(spec, field) {
  const result = spawnSync("npm", ["view", spec, field, "--json"], {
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

  if (!dryRun) {
    for (const pkg of published) {
      const tags = npmView(pkg.name, "dist-tags") ?? {};
      if (tags[preTag] !== pkg.version) {
        console.error(`::error::${pkg.name}: dist-tag ${preTag} is ${tags[preTag]}, expected ${pkg.version}`);
        failed.push(pkg);
      }
      // A package's very first publish may be assigned `latest` by the registry.
      if (pkg.latestBefore !== undefined && tags.latest !== pkg.latestBefore) {
        console.error(
          `::error::${pkg.name}: latest moved from ${pkg.latestBefore} to ${tags.latest}; ` +
            `restore with: npm dist-tag add ${pkg.name}@${pkg.latestBefore} latest`
        );
        failed.push(pkg);
      }
    }
  }

  if (published.length > 0) {
    // Creates `<name>@<version>` git tags for everything just published.
    const tagStatus = run("pnpm", ["changeset", "tag"]);
    if (tagStatus !== 0) failed.push({ name: "changeset tag", version: "" });
  } else if (failed.length === 0) {
    console.log("No unpublished package versions found.");
  }

  if (failed.length > 0) {
    console.error(`::error::Failed to publish: ${failed.map((pkg) => pkg.name).join(", ")}`);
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
