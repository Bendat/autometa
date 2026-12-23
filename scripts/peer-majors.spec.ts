import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { PROVED_VERSIONS } from "./consumer-versions.mjs";

/**
 * A published peer range claims only what CI proves (D-197). Every package that takes a test host or Vite as a peer
 * names each major it claims, and a project of `verify-consumer-install.mjs` installs that major and runs a feature
 * with it. A range with no upper bound claims majors that do not exist yet, so it is refused.
 */
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const PROVED_PEERS = ["vitest", "vite", "jest"] as const;

interface Manifest {
  readonly name: string;
  readonly private?: boolean;
  readonly peerDependencies?: Readonly<Record<string, string>>;
}

const manifests: Manifest[] = readdirSync(join(repoRoot, "packages"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => JSON.parse(readFileSync(join(repoRoot, "packages", entry.name, "package.json"), "utf8")) as Manifest)
  .filter((manifest) => manifest.private !== true);

const claims = manifests.flatMap((manifest) =>
  PROVED_PEERS.flatMap((peer) => {
    const range = manifest.peerDependencies?.[peer];
    return range === undefined ? [] : [{ name: manifest.name, peer, range }];
  })
);

/** The majors a range such as `^29.0.0 || ^30.0.0` claims, or `undefined` for any other form. */
const claimedMajors = (range: string): number[] | undefined => {
  const majors = range.split("||").map((part) => /^\^(\d+)\.0\.0$/u.exec(part.trim())?.[1]);
  return majors.some((major) => major === undefined) ? undefined : majors.map(Number);
};

/** The majors of a peer that some consumer-install project installs. */
const provedMajors = (peer: (typeof PROVED_PEERS)[number]): number[] =>
  Object.values(PROVED_VERSIONS).flatMap((versions) => {
    const version = versions[peer];
    return version === undefined ? [] : [Number(/\d+/u.exec(version)?.[0])];
  });

describe("peer ranges", () => {
  it("are declared by the host packages", () => {
    expect(claims.map(({ name, peer }) => `${name} ${peer}`).sort()).toEqual([
      "@autometa/jest-executor jest",
      "@autometa/jest-transformer jest",
      "@autometa/vitest-executor vitest",
      "@autometa/vitest-plugins vite",
      "@autometa/vitest-plugins vitest",
    ]);
  });

  it.each(claims)("$name claims only the $peer majors a consumer-install project runs ($range)", ({ peer, range }) => {
    const claimed = claimedMajors(range);
    expect(claimed, "write the range as ^N.0.0 alternatives").toBeDefined();
    expect(claimed?.filter((major) => !provedMajors(peer).includes(major))).toEqual([]);
  });
});
