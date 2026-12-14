import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * What the `--conditions` (`-C`) flags of a Node process ask for, from its arguments and `NODE_OPTIONS`.
 * Node adds them to the conditions it resolves package exports with, for `import` and `require` alike.
 */
export const userConditions = (execArgv: readonly string[], nodeOptions: string | undefined): string[] => {
  const words = [...execArgv, ...(nodeOptions?.split(/\s+/u).filter(Boolean) ?? [])];
  const found: string[] = [];
  for (const [index, word] of words.entries()) {
    const inline = /^(?:--conditions|-C)=(.+)$/u.exec(word);
    if (inline?.[1]) {
      found.push(inline[1]);
    } else if ((word === "--conditions" || word === "-C") && words[index + 1] !== undefined) {
      found.push(words[index + 1] as string);
    }
  }
  return found;
};

/**
 * The conditions Node resolves an `import` with: `node`, `import` and `default`, `node-addons` unless addons are
 * off, `module-sync` where this Node has it (`require(esm)`), and any `--conditions` this process was started with.
 * Never `module`: that is for bundlers, which is why esbuild's own lookup cannot stand in for Node's.
 */
export const importConditions = (
  extra: readonly string[] = userConditions(process.execArgv, process.env.NODE_OPTIONS)
): ReadonlySet<string> => {
  const conditions = new Set<string>(["node", "import", "default", ...extra]);
  if (!process.execArgv.includes("--no-addons")) {
    conditions.add("node-addons");
  }
  if ((process.features as { require_module?: boolean }).require_module === true) {
    conditions.add("module-sync");
  }
  return conditions;
};

type Target = string | null | readonly Target[] | { readonly [key: string]: Target };

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const resolveTarget = (target: Target, match: string, packageDir: string, conditions: ReadonlySet<string>): string | undefined => {
  if (typeof target === "string") {
    return target.startsWith("./") ? resolve(packageDir, target.replace(/\*/gu, match)) : undefined;
  }
  if (Array.isArray(target)) {
    for (const entry of target as readonly Target[]) {
      const found = resolveTarget(entry, match, packageDir, conditions);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }
  if (target !== null && typeof target === "object") {
    // The first key, in the order the package wrote them, that is one of the conditions.
    for (const [key, value] of Object.entries(target)) {
      if (conditions.has(key)) {
        const found = resolveTarget(value, match, packageDir, conditions);
        if (found !== undefined) {
          return found;
        }
      }
    }
  }
  return undefined;
};

const resolveExports = (exportsField: Target, subpath: string, packageDir: string, conditions: ReadonlySet<string>): string | undefined => {
  const isMap = typeof exportsField === "object" && exportsField !== null && !Array.isArray(exportsField) &&
    Object.keys(exportsField).some((key) => key.startsWith("."));
  const map: { readonly [key: string]: Target } = isMap ? (exportsField as { readonly [key: string]: Target }) : { ".": exportsField };
  if (subpath in map && !subpath.includes("*")) {
    return resolveTarget(map[subpath] as Target, "", packageDir, conditions);
  }
  let best: { readonly key: string; readonly match: string } | undefined;
  for (const key of Object.keys(map)) {
    const star = key.indexOf("*");
    if (star < 0) {
      continue;
    }
    const prefix = key.slice(0, star);
    const suffix = key.slice(star + 1);
    if (subpath.startsWith(prefix) && subpath.length >= key.length && subpath.endsWith(suffix) && (!best || prefix.length > best.key.indexOf("*"))) {
      best = { key, match: subpath.slice(prefix.length, subpath.length - suffix.length) };
    }
  }
  return best ? resolveTarget(map[best.key] as Target, best.match, packageDir, conditions) : undefined;
};

const MAIN_CANDIDATES = (main: string): string[] => [main, `${main}.js`, `${main}.json`, `${main}.node`, `${main}/index.js`, `${main}/index.json`, `${main}/index.node`];

const findPackageDir = (name: string, fromDir: string): string | undefined => {
  for (let dir = resolve(fromDir); ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", ...name.split("/"));
    if (existsSync(join(candidate, "package.json"))) {
      return candidate;
    }
    if (dirname(dir) === dir) {
      return undefined;
    }
  }
};

/**
 * The file a bare `import "pkg"` or `import("pkg/sub")` names from a file in `fromDir`, found the way Node's
 * ES module loader finds it (the package's `exports` with Node's conditions, else `main`), not the way a
 * bundler does (`module`, `browser`). It returns an absolute path with symlinks resolved, or `undefined` when
 * Node would not resolve it, or when this resolver cannot say; the caller then leaves the name as written.
 */
export const resolveAsNodeImport = (
  specifier: string,
  fromDir: string,
  conditions: ReadonlySet<string> = importConditions()
): string | undefined => {
  const segments = specifier.split("/");
  const name = specifier.startsWith("@") ? segments.slice(0, 2).join("/") : (segments[0] as string);
  const rest = specifier.slice(name.length);
  const packageDir = findPackageDir(name, fromDir);
  if (!packageDir) {
    return undefined;
  }
  let manifest: { main?: unknown; exports?: Target };
  try {
    manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as typeof manifest;
  } catch {
    return undefined;
  }
  let file: string | undefined;
  if (manifest.exports !== undefined && manifest.exports !== null) {
    file = resolveExports(manifest.exports, `.${rest}`, packageDir, conditions);
  } else if (rest === "") {
    const main = typeof manifest.main === "string" ? manifest.main : "index.js";
    file = [...MAIN_CANDIDATES(main), "index.js"].map((candidate) => resolve(packageDir, candidate)).find(isFile);
  } else {
    file = resolve(packageDir, `.${rest}`);
  }
  if (file === undefined || !isFile(file)) {
    return undefined;
  }
  return realpathSync(file);
};
