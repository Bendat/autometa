// Reading a package's npm dist-tags right after a publish.
//
// `npm view <pkg> dist-tags` reads the package's metadata document, which the registry serves through a cache that can
// lag a publish by several minutes; a brand-new package can read as missing for a while. `npm dist-tag ls <pkg>` asks
// the registry's dist-tags endpoint, which answers from the registry itself, so it settles first.
import { spawnSync } from "node:child_process";

/**
 * Waits between dist-tag reads after a publish: about eight minutes in all. Even the dist-tags endpoint can take a few
 * minutes to show a new package, and a publish that is reported as failed only because the registry was slow sends
 * someone to repair tags that are already right.
 */
export const DIST_TAG_RETRY_DELAYS_MS = [5_000, 10_000, 20_000, 30_000, 45_000, 60_000, 60_000, 90_000, 150_000];

/** The `tag: version` lines `npm dist-tag ls` prints, as a record. Lines of any other shape are ignored. */
export function parseDistTagList(text) {
  const tags = {};
  for (const line of text.split(/\r?\n/u)) {
    const match = /^\s*([^\s:]+):\s*(\S+)\s*$/u.exec(line);
    if (match) tags[match[1]] = match[2];
  }
  return tags;
}

const defaultSpawn = (command, args) => {
  const result = spawnSync(command, args, { encoding: "utf8", env: process.env });
  return { status: result.status, stdout: result.stdout ?? "" };
};

/**
 * A package's dist-tags from the registry's dist-tags endpoint, or `undefined` when the registry cannot say (the
 * package is not visible yet, or the command failed), so that the caller reads again later.
 */
export function readDistTags(name, spawn = defaultSpawn) {
  const result = spawn("npm", ["dist-tag", "ls", name]);
  if (result.status !== 0) return undefined;
  return parseDistTagList(result.stdout);
}
