import { readFileSync } from "node:fs";

/**
 * Which stack frames belong to the framework, so the report can point at the user's own code.
 *
 * A failure's code frame is the first frame of its stack that is not the framework's. A frame is the
 * framework's when its file is:
 *
 * - Node's own (`node:` URLs and `internal/` modules);
 * - inside an installed Autometa package: `node_modules/@autometa/<any>/`, including pnpm's
 *   `node_modules/.pnpm/@autometa+<any>@<version>/` store folders;
 * - in a compiled-steps cache folder;
 * - inside a package of the Autometa workspace, in whatever folder it lives in (`packages/<any>/src/`,
 *   `packages/<any>/dist/`): the nearest `package.json` above the file names an `@autometa/*` package, and the file is in that
 *   package's `src/` or `dist/`.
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
  /(?:^|\/)node_modules\/@autometa\//,
  /(?:^|\/)\.pnpm\/@autometa\+/,
  /(?:^|\/)packages\/(?:runner|executor|errors|cli|assertions)\/(?:src|dist)\//,
  /\/\.autometa-cli\/cache\//,
  /\/\.autometa\/cache\//,
  /\/node_modules\/\.cache\/autometa\//,
];

/** The name written in the `package.json` of exactly this folder (forward slashes), or `undefined` if it has none. */
export type PackageNameReader = (folder: string) => string | undefined;

interface OwningPackage {
  readonly name: string;
  readonly folder: string;
}

const owners = new Map<string, OwningPackage | null>();

const readPackageNameOfFolder: PackageNameReader = (folder) => {
  try {
    const parsed: unknown = JSON.parse(readFileSync(`${folder}/package.json`, "utf8"));
    const name = (parsed as { name?: unknown } | null)?.name;
    return typeof name === "string" ? name : "";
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
    const name = read(folder);
    if (name !== undefined) {
      found = { name, folder };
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
 * Whether a stack frame's file belongs to Node or to Autometa rather than to the user's project.
 *
 * `readPackageName` is how a folder's `package.json` is read; the default reads the file system, and a
 * test passes its own to describe a layout (a Windows one, say) that this machine does not have.
 */
export function isFrameworkStackFile(file: string, readPackageName?: PackageNameReader): boolean {
  const normalized = file.replace(/\\/g, "/");
  if (FRAMEWORK_FRAME_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return true;
  }
  const owner = owningPackage(normalized, readPackageName ?? readPackageNameOfFolder, readPackageName ? undefined : owners);
  if (!owner?.name.startsWith("@autometa/")) {
    return false;
  }
  // Only the package's own source and build output: a project that happens to sit inside a package's folder
  // (a fixture under `packages/cli/.conformance/`, say) is the user's code, not the package's.
  return /^(?:src|dist)\//.test(normalized.slice(owner.folder.length + 1));
}
