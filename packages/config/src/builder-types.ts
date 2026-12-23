/**
 * The module format of the standalone runtime's bundle: `"cjs"` (CommonJS) or `"esm"` (ES modules).
 */
export type ModuleFormat = "cjs" | "esm";

/**
 * What `builder.sourcemap` takes, as esbuild reads it: `"inline"` puts the map in the bundle, `true` writes it beside
 * the bundle with a comment that links it, `"external"` writes it beside the bundle without the comment, and `false`
 * makes none.
 */
export type SourceMapSetting = boolean | "inline" | "external";

/**
 * What each `builder.hooks` function is given: the build that is about to run, or has just run.
 */
export interface BuildHookContext {
  /** The project folder the bundle is built for. */
  readonly cwd: string;
  /** The project's Autometa cache folder. */
  readonly cacheDir: string;
  /**
   * The folder this run writes its bundle to: `<builder.outDir, or the cache folder's modules>/<format>/<run folder>`.
   * It is created before the `before` hooks run and belongs to this run alone, so runs at the same time never share
   * one; read the bundle from `outDir` rather than from a path you built yourself. Under the default location it is
   * removed when the process exits. Under a `builder.outDir` of your own it is kept for you to read, and removed by a
   * later run once its process is gone (or after a day, for a folder from another machine).
   */
  readonly outDir: string;
  /** The files that go into the bundle, as absolute paths, in the order they load. */
  readonly entries: readonly string[];
  /** The bundle's module format, with the default filled in. */
  readonly format: ModuleFormat;
  /** The esbuild target, with the default filled in. */
  readonly target?: string | string[];
  /** The source map setting, with the default filled in. */
  readonly sourcemap?: SourceMapSetting;
  /** The absolute path of `builder.tsconfig`. Absent when the config names none. */
  readonly tsconfig?: string;
  /** Every module left out of the bundle: Node's own, the ones always left out and `builder.external`. */
  readonly external?: string[];
}

/**
 * A function of `builder.hooks`: it may return a promise, which the build waits for.
 */
export type BuildHook = (context: BuildHookContext) => void | Promise<void>;

/**
 * The `builder.hooks` block: functions run before and after the bundle is built.
 */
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
   * Whether the bundle carries a source map. `"inline"` puts it in the bundle, `true` writes it beside the bundle with a
   * comment that links it, `"external"` writes it beside the bundle without the comment, and `false` makes none. Default:
   * `"inline"`, which is what lets a failure name the step's own file and line.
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