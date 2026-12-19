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
  /**
   * Functions run, in order, before the bundle is built; each is given the build's `BuildHookContext`. Default: none.
   *
   * @example
   * builder: { hooks: { before: [({ outDir }) => console.log(`bundling into ${outDir}`)] } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#builder-keys
   */
  before?: BuildHook[] | undefined;
  /**
   * Functions run, in order, after the bundle is built; each is given the build's `BuildHookContext`. Default: none.
   *
   * @example
   * builder: { hooks: { after: [({ outDir }) => console.log(`bundled into ${outDir}`)] } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#builder-keys
   */
  after?: BuildHook[] | undefined;
}

/**
 * How the CLI bundles the project's step, support and event files before the standalone runtime loads them. Every key is
 * optional.
 */
export interface BuilderConfig {
  /**
   * The module format of the bundle: `"cjs"` or `"esm"`. Default: `"cjs"`.
   *
   * @example
   * builder: { format: "esm" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#builder-keys
   */
  format?: ModuleFormat | undefined;
  /**
   * The esbuild target, one string or a list. Default: `"node20"`.
   *
   * @example
   * builder: { target: "node22" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#builder-keys
   */
  target?: string | string[] | undefined;
  /**
   * Whether the bundle carries a source map: `true`, `false`, `"inline"` or `"external"`. Default: `"inline"`, which is what
   * lets a failure name the step's own file and line.
   *
   * @example
   * builder: { sourcemap: "external" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#builder-keys
   */
  sourcemap?: SourceMapSetting | undefined;
  /**
   * The `tsconfig` file the bundler reads, relative to the folder that holds the config. Default: unset, so esbuild looks for
   * the nearest one.
   *
   * @example
   * builder: { tsconfig: "tsconfig.autometa.json" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#builder-keys
   */
  tsconfig?: string | undefined;
  /**
   * Module names left out of the bundle and imported at run time, as well as the ones that are always left out: Node's own
   * modules, `@autometa/*`, `@cucumber/*` and `p-limit`. Default: none.
   *
   * @example
   * builder: { external: ["sharp", "better-sqlite3"] }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#builder-keys
   */
  external?: string[] | undefined;
  /**
   * The folder the bundles are written to, relative to the folder that holds the config. Default: unset, so they go in the
   * cache folder's `modules` folder and are removed when the process exits. Under a folder of your own they are kept for you to
   * read, and a later run removes one once its process is gone.
   *
   * @example
   * builder: { outDir: ".autometa/bundle" }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#builder-keys
   */
  outDir?: string | undefined;
  /**
   * Functions run before and after the bundle is built. Default: none.
   *
   * @example
   * builder: { hooks: { before: [() => console.log("bundling")] } }
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#builder-keys
   */
  hooks?: BuilderHooks | undefined;
}