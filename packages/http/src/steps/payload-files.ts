import { readFileSync } from "node:fs";
import { relative, resolve as resolveFsPath, isAbsolute } from "node:path";
import { getRegistry } from "@autometa/suite-tree";
import { httpStepsError, toPosixPath } from "./errors";
import { finishRequestValue, resolveTemplate, resolveTemplateString, type TemplateRuntimeContext } from "./templates";

export interface PayloadFileOptions {
  /** The folder a relative name is read from; the project root when a pack does not set one. */
  readonly payloadDir?: string | undefined;
  /** Where the name must stay: a name that leaves the folder is refused (`file('../x')`). A step's own path is the user's. */
  readonly confine?: boolean;
}

/** The folder payload files are read from: the pack's `payloadDir` under the project root, or the project root itself. */
export function payloadBaseDir(payloadDir: string | undefined): string {
  const projectRoot = getRegistry().envContext?.root ?? process.cwd();
  return payloadDir !== undefined ? resolveFsPath(projectRoot, payloadDir) : projectRoot;
}

/**
 * Reads a payload file for a request: `the request body is the file {string}` and `file('name')` in a placeholder read it
 * the same way. A `.json` file is parsed and its placeholders resolved; any other file is text, with its placeholders
 * resolved. A file that names another with `file(...)` is read through the same function, and one that leads back to a
 * file being read is AM4510.
 */
export function readPayloadFile(name: string, options: PayloadFileOptions, ctx: TemplateRuntimeContext): unknown {
  const stepLabel = ctx.stepLabel;
  const locOpt = ctx.location ? { location: ctx.location } : undefined;
  const baseDir = payloadBaseDir(options.payloadDir);
  const resolvedPath = resolveFsPath(baseDir, name);

  if (options.confine === true) {
    const outside = relative(baseDir, resolvedPath);
    if (outside === "" || outside.startsWith("..") || isAbsolute(outside)) {
      throw httpStepsError(
        "AM4510",
        `'${stepLabel}': file('${name}') is outside the payload folder "${toPosixPath(baseDir)}". Name a file inside it.`,
        locOpt
      );
    }
  }

  const stack = ctx.fileStack ?? [];
  if (stack.includes(resolvedPath)) {
    const chain = [...stack.slice(stack.indexOf(resolvedPath)), resolvedPath].map((entry) => relative(baseDir, entry) || entry);
    throw httpStepsError(
      "AM4510",
      `'${stepLabel}': file('${name}') includes itself: ${chain.map(toPosixPath).join(" -> ")}.`,
      locOpt
    );
  }

  let content: string;
  try {
    content = readFileSync(resolvedPath, "utf8");
  } catch (error) {
    throw httpStepsError(
      "AM4505",
      `'${stepLabel}': could not read payload file "${toPosixPath(resolvedPath)}": ${toPosixPath(error instanceof Error ? error.message : String(error))}`,
      { ...locOpt, cause: error }
    );
  }

  const inner: TemplateRuntimeContext = { ...ctx, fileStack: [...stack, resolvedPath] };
  if (name.toLowerCase().endsWith(".json")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch (error) {
      throw httpStepsError(
        "AM4505",
        `'${stepLabel}': invalid JSON in file "${toPosixPath(resolvedPath)}": ${error instanceof Error ? error.message : String(error)}`,
        { ...locOpt, cause: error }
      );
    }
    return resolveTemplate(parsed, inner);
  }
  return resolveTemplateString(content, inner);
}

/**
 * Reads a payload file as the body of a request: as `readPayloadFile` does, and a `.json` file also has its markers read
 * (`#null` is sent as `null`, `#notpresent` leaves the key out). A text file is sent as written. A file `file('x.json')`
 * names inside another is not finished on its own: the body it ends up in is, once.
 */
export function readJsonPayloadFile(name: string, options: PayloadFileOptions, ctx: TemplateRuntimeContext): unknown {
  const content = readPayloadFile(name, options, ctx);
  return name.toLowerCase().endsWith(".json") ? finishRequestValue(content) : content;
}
