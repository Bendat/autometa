import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Which stack frames are not the project's own, so the report can point at the user's own code.
 *
 * A failure's code frame is the first frame of its stack that is the project's. A frame is not the project's
 * when its file is:
 *
 * - Node's own (`node:` URLs and `internal/` modules);
 * - under any `node_modules`: a dependency (commander's `parseAsync`, a client library), Autometa's own packages among
 *   them. A dependency is never where the code frame lands, and its frames are counted in the line that says how many
 *   were hidden;
 * - inside an installed Autometa package: `node_modules/@autometa/<any>/`, including pnpm's
 *   `node_modules/.pnpm/@autometa+<any>@<version>/` store folders;
 * - in a compiled-steps cache folder;
 * - inside a package of the Autometa workspace, in whatever folder it lives in (`packages/<any>/src/`,
 *   `packages/<any>/dist/`): the nearest `package.json` above the file names an `@autometa/*` package, and the file is in that
 *   package's `src/` or `dist/`. A package marked `"private": true` is never the framework: every published Autometa package
 *   is public, and the examples and conformance projects are private, so they are projects.
 *
 * The last test reads `package.json` files rather than matching `packages/<any>/`, because a user's own
 * monorepo has a `packages/` folder too, and a step file of theirs must stay theirs.
 *
 * A path is tested in its forward-slash form, so a Windows path (`C:\repo\packages\env\src\a.ts`) goes
 * through the same checks as a POSIX one.
 */
const FRAMEWORK_FRAME_PATTERNS: readonly RegExp[] = [
  /^node:/,
  /node:internal\//,
  /internal\/(?:modules|process)/,
  /(?:^|\/)node_modules\//,
  /(?:^|\/)node_modules\/@autometa\//,
  /(?:^|\/)\.pnpm\/@autometa\+/,
  /\/\.autometa-cli\/cache\//,
  /\/\.autometa\/cache\//,
  /\/node_modules\/\.cache\/autometa\//,
];

/** What a folder's `package.json` says about its package, or `undefined` if the folder has none. */
export interface PackageManifest {
  readonly name: string;
  readonly private?: boolean;
}

/** How a folder's `package.json` is read (a folder is the one written in forward slashes). */
export type PackageNameReader = (folder: string) => PackageManifest | undefined;

interface OwningPackage {
  readonly name: string;
  readonly folder: string;
  readonly private: boolean;
}

const owners = new Map<string, OwningPackage | null>();

const readPackageManifestOfFolder: PackageNameReader = (folder) => {
  try {
    const parsed = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as
      | { name?: unknown; private?: unknown }
      | null;
    return {
      name: typeof parsed?.name === "string" ? parsed.name : "",
      private: parsed?.private === true,
    };
  } catch {
    return undefined;
  }
};

/** The package a file belongs to: the one whose `package.json` is the nearest above it. */
function owningPackage(
  file: string,
  read: PackageNameReader,
  cache: Map<string, OwningPackage | null> | undefined
): OwningPackage | undefined {
  let folder = file.slice(0, Math.max(file.lastIndexOf("/"), 0));
  const visited: string[] = [];
  let found: OwningPackage | undefined;
  while (folder.length > 0) {
    const cached = cache?.get(folder);
    if (cached !== undefined) {
      found = cached ?? undefined;
      break;
    }
    visited.push(folder);
    const manifest = read(folder);
    if (manifest !== undefined) {
      found = { name: manifest.name, folder, private: manifest.private === true };
      break;
    }
    const slash = folder.lastIndexOf("/");
    if (slash < 0) {
      break;
    }
    folder = folder.slice(0, slash);
  }
  for (const seen of visited) {
    cache?.set(seen, found ?? null);
  }
  return found;
}

/**
 * Whether a stack frame's file belongs to Node, to Autometa or to a dependency rather than to the user's project.
 *
 * `readPackageName` is how a folder's `package.json` is read; the default reads the file system, and a
 * test passes its own to describe a layout (a Windows one, say) that this machine does not have.
 */
export function isFrameworkStackFile(file: string, readPackageName?: PackageNameReader): boolean {
  const normalized = file.replace(/\\/g, "/");
  if (FRAMEWORK_FRAME_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return true;
  }
  const owner = owningPackage(normalized, readPackageName ?? readPackageManifestOfFolder, readPackageName ? undefined : owners);
  if (!owner?.name.startsWith("@autometa/") || owner.private) {
    return false;
  }
  // Only the package's own source and build output: a project that happens to sit inside a package's folder
  // (a fixture under `packages/cli/.conformance/`, say) is the user's code, not the package's.
  return /^(?:src|dist)\//.test(normalized.slice(owner.folder.length + 1));
}
