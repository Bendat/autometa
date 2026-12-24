import { createRequire } from "node:module";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { DiagnosticError } from "@autometa/errors";

import { otlpSource, type OtlpSourceOptions } from "./otlp";
import type { TraceSource } from "./types";

/** The config's `tracing.source`: the built-in `otlp` source, or a module that builds one. */
export type TraceSourceConfig =
  | { readonly otlp: OtlpSourceOptions }
  | { readonly use: string; readonly options?: unknown };

/** The code for a `tracing.source.use` that does not give a source. */
export const SOURCE_UNUSABLE_CODE = "AM4607";

const unusable = (use: string, reason: string): DiagnosticError =>
  new DiagnosticError(
    SOURCE_UNUSABLE_CODE,
    `tracing.source.use "${use}" cannot be used: ${reason}. It takes a package, or a file of the project, whose default export builds a trace source.`,
    { exitCode: 2 }
  );

const load = async (use: string, root: string): Promise<unknown> => {
  if (use.startsWith(".") || isAbsolute(use)) {
    return import(pathToFileURL(resolve(root, use)).href);
  }
  // Resolved from the project, which is where the adapter is installed.
  return import(pathToFileURL(createRequire(join(root, "package.json")).resolve(use)).href);
};

/**
 * The source the config describes. `root` is the project's folder, which a module is resolved from.
 *
 * @example
 * ```ts
 * import { loadTraceSource } from "@autometa/traces-fetch";
 *
 * const source = await loadTraceSource({ otlp: { url: "http://127.0.0.1:16686/api/v3/traces/{traceId}" } }, process.cwd());
 * ```
 */
export const loadTraceSource = async (config: TraceSourceConfig, root: string): Promise<TraceSource> => {
  if ("otlp" in config) {
    return otlpSource(config.otlp);
  }
  let loaded: unknown;
  try {
    loaded = await load(config.use, root);
  } catch (error) {
    throw unusable(config.use, (error as Error).message);
  }
  let factory = (loaded as { default?: unknown }).default;
  // A CommonJS module transpiled from TypeScript holds its default export one level down.
  if (typeof factory !== "function") {
    factory = (factory as { default?: unknown } | undefined)?.default;
  }
  if (typeof factory !== "function") {
    throw unusable(config.use, "its default export is not a function");
  }
  const source = (await (factory as (options: unknown) => unknown)(config.options)) as TraceSource | undefined;
  if (typeof source?.name !== "string" || typeof source.fetch !== "function") {
    throw unusable(config.use, "what its default export returns has no name and fetch");
  }
  return source;
};
