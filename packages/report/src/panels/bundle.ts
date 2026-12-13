import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { runInNewContext } from "node:vm";

import { AM3410, AM3411, ReportError, causeText } from "../errors.js";
import { PANEL_GLOBAL, checkPanelModule } from "./module.js";
import type { EmbeddedPanel } from "./types.js";

const shown = (path: string): string => path.replace(/\\/g, "/");

/**
 * How a module is named in messages and in the report file: relative to the working folder, and never a
 * path of this machine. A module outside the working folder is named by its file name alone.
 */
function displayName(file: string, cwd: string): string {
  const from = shown(relative(cwd, file));
  return from === "" || isAbsolute(from) || from.startsWith("../") || from === ".."
    ? basename(file)
    : from;
}

/**
 * Bundles panel modules into scripts the report file can carry. Each module is built with esbuild into
 * one script that holds the module and everything it imports (a `.ts` or `.tsx` panel, a JSON file, a
 * helper), so the report opens with no file beside it and fetches nothing. A module that cannot be read
 * or built is AM3410.
 *
 * The built script is then evaluated once, with no browser in reach, only to read the module's default
 * export: a module that is not a panel module (no `register`, or an `apiVersion` this report does not offer)
 * is AM3411. `register` is never called here. A module whose top level needs the page (it reads `document`)
 * cannot be checked this way; it is embedded as it is, and the report checks it again when it opens.
 *
 * `paths` are read relative to `cwd`, the working folder by default.
 */
export async function readPanels(
  paths: readonly string[],
  cwd: string = process.cwd()
): Promise<EmbeddedPanel[]> {
  const embedded: EmbeddedPanel[] = [];
  const seen = new Set<string>();
  for (const path of paths) {
    const file = resolve(cwd, path);
    if (seen.has(file)) {
      continue;
    }
    seen.add(file);
    const name = displayName(file, cwd);
    const code = await bundle(file, name);
    const module = evaluate(code);
    if (module.evaluated) {
      const checked = checkPanelModule(module.exports, name);
      if (!checked.ok) {
        throw new ReportError(AM3411, checked.message);
      }
    }
    embedded.push({ file: name, code });
  }
  return embedded;
}

async function bundle(file: string, name: string): Promise<string> {
  // Loaded here, so building a report with no panels never loads a bundler.
  const { build } = await import("esbuild");
  try {
    const result = await build({
      entryPoints: [file],
      // The comments that mark where each file starts are relative to the module's own folder, not to a path of this machine.
      absWorkingDir: dirname(file),
      bundle: true,
      write: false,
      format: "iife",
      globalName: PANEL_GLOBAL,
      platform: "browser",
      target: "es2022",
      jsx: "transform",
      jsxFactory: "h",
      jsxFragment: "Fragment",
      legalComments: "none",
      logLevel: "silent",
      sourcemap: false,
    });
    const output = result.outputFiles[0]?.text;
    if (output === undefined) {
      throw new Error("the bundler wrote nothing");
    }
    return output;
  } catch (cause) {
    const errors = (cause as { errors?: { text: string; location?: { file: string; line: number } | null }[] })
      .errors;
    const first = errors?.[0];
    const where =
      first?.location == null
        ? ""
        : ` (${shown(first.location.file)}:${first.location.line})`;
    throw new ReportError(
      AM3410,
      `Cannot build the panel module "${name}": ${
        first === undefined ? causeText(cause) : `${first.text}${where}`
      }`,
      cause
    );
  }
}

function evaluate(code: string): { evaluated: boolean; exports?: unknown } {
  try {
    const exports = runInNewContext(`${code}\n;${PANEL_GLOBAL};`, {}, {
      timeout: 2000,
    });
    return { evaluated: true, exports };
  } catch {
    return { evaluated: false };
  }
}
