export type ModuleFormat = "cjs" | "esm";

export type SourceMapSetting = boolean | "inline" | "external";

export interface BuildHookContext {
  readonly cwd: string;
  readonly cacheDir: string;
  /**
   * The folder this run writes its bundle to: `<builder.outDir, or the cache folder's modules>/<format>/<run folder>`.
   * It is created before the `before` hooks run and belongs to this run alone, so runs at the same time never share
   * one; read the bundle from `outDir` rather than from a path you built yourself. Under the default location it is
   * removed when the process exits. Under a `builder.outDir` of your own it is kept for you to read, and removed by a
   * later run once its process is gone (or after a day, for a folder from another machine).
   */
  readonly outDir: string;
  readonly entries: readonly string[];
  readonly format: ModuleFormat;
  readonly target?: string | string[];
  readonly sourcemap?: SourceMapSetting;
  readonly tsconfig?: string;
  readonly external?: string[];
}

export type BuildHook = (context: BuildHookContext) => void | Promise<void>;

export interface BuilderHooks {
  before?: BuildHook[] | undefined;
  after?: BuildHook[] | undefined;
}

export interface BuilderConfig {
  format?: ModuleFormat | undefined;
  target?: string | string[] | undefined;
  sourcemap?: SourceMapSetting | undefined;
  tsconfig?: string | undefined;
  external?: string[] | undefined;
  outDir?: string | undefined;
  hooks?: BuilderHooks | undefined;
}