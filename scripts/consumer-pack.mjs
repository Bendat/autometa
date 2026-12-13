/**
 * What the two consumer checks share: finding the publishable packages, packing them with `pnpm pack`, and
 * running a command. `verify-consumer-types.mjs` and `verify-consumer-install.mjs` each install the tarballs
 * into scratch projects, with `pnpm.overrides` (or the package manager's own override field) pointing every
 * `@autometa/*` name at its tarball, so a package's own dependencies resolve to what would be published.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = join(root, "packages");

/** The pnpm to pack and install with: the executable `PNPM_BIN` names, else `pnpm` from the path. */
export const pnpm = process.env.PNPM_BIN ?? "pnpm";

/** Runs a command and returns its result (never throws on a non-zero exit). */
export function run(command, commandArgs, cwd, extra = {}) {
  const result = spawnSync(command, commandArgs, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...extra,
  });
  if (result.error) throw result.error;
  return result;
}

/** Runs a command and throws, after printing its output, when it exits non-zero. */
export function must(command, commandArgs, cwd) {
  const result = run(command, commandArgs, cwd);
  if (result.status !== 0) {
    console.error(`$ ${command} ${commandArgs.join(" ")}\n${result.stdout}\n${result.stderr}`);
    throw new Error(`${command} ${commandArgs[0]} failed (exit ${result.status})`);
  }
  return result;
}

/** Every package under `packages/` that is not private: `{ dir, manifest }`, sorted by folder. */
export function publishablePackages() {
  const packages = [];
  for (const dir of readdirSync(packagesDir).sort()) {
    const manifestPath = join(packagesDir, dir, "package.json");
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (manifest.private || !manifest.name) continue;
    packages.push({ dir: join(packagesDir, dir), manifest });
  }
  return packages;
}

/** Packs every package into `tarballs` (emptied first). The packages must be built. */
export function packAll(packages, tarballs) {
  rmSync(tarballs, { recursive: true, force: true });
  mkdirSync(tarballs, { recursive: true });
  for (const pkg of packages) {
    must(pnpm, ["pack", "--pack-destination", tarballs], pkg.dir);
  }
}

/** The tarball `packAll` wrote for a package name. */
export function tarballFor(tarballs, name) {
  const prefix = `${name.replace("@", "").replace("/", "-")}-`;
  const matches = readdirSync(tarballs).filter(
    (file) => file.startsWith(prefix) && /^\d/.test(file.slice(prefix.length))
  );
  if (matches.length !== 1) throw new Error(`expected one tarball for ${name}, found ${matches.length}`);
  return join(tarballs, matches[0]);
}
