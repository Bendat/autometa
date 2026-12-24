import { existsSync } from "node:fs";
import { resolve, isAbsolute, relative, dirname, join } from "path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { clearProjectCache, getProject, shareRunId } from "@autometa/project/runtime";

/**
 * The Autometa Vitest plugin. The project (from the manifest `AUTOMETA_MANIFEST` names, or resolved in this
 * process) decides which files a feature loads and where it runs; the plugin hands Vite's loaders to
 * `loadFeature` and registers what it returns.
 */
export function autometa(): Plugin {
  let projectRoot: string | undefined;

  /**
   * The transform: the project (from the manifest `AUTOMETA_MANIFEST` names, or resolved in this
   * process) decides which files the feature loads and where it runs. This module only hands Vite's
   * loaders to `loadFeature` and registers what it returns.
   */
  const transformFeature = async (code: string, cleanId: string) => {
    const rootDir = projectRoot ?? process.cwd();
    const handle = await getProject({ cwd: rootDir });
    const { model } = handle;
    const stepFiles = model.files?.steps ?? [];
    if (stepFiles.length === 0) {
      throw new Error(
        "Autometa config did not resolve any step files within the current project root."
      );
    }

    const featureFile = normalizeSlashes(isAbsolute(cleanId) ? cleanId : resolve(rootDir, cleanId));
    const importerDir = dirname(featureFile);
    const files = Array.from(new Set([...(model.files?.events ?? []), ...(model.files?.support ?? []), ...stepFiles]));
    const loaders = files
      .map((file) => {
        const absolute = normalizeSlashes(resolve(handle.root, file));
        return `${toCodeLiteral(absolute)}: () => import(${toCodeLiteral(
          toImportSpecifier(absolute, importerDir)
        )})`;
      })
      .join(",\n              ");

    return {
      code: String.raw`
            import { describe } from 'vitest';
            import { loadFeature, execute, coordinateRunnerFeature } from ${toCodeLiteral(locateRuntime())};

            const __AUTOMETA_LOADERS = {
              ${loaders}
            };

            const __entry = await loadFeature({
              feature: ${toCodeLiteral(featureFile)},
              source: ${toCodeLiteral(code)},
              cwd: ${toCodeLiteral(normalizeSlashes(rootDir))},
              loaders: __AUTOMETA_LOADERS,
            });

            describe(__entry.feature.name, () => {
              const { plan, adapter } = coordinateRunnerFeature({
                feature: __entry.feature,
                environment: __entry.environment,
                config: __entry.config,
                plan: __entry.plan
              });

              execute({ plan, adapter, config: __entry.config, quarantine: __entry.quarantine });
            });
          `,
      map: null,
    };
  };

  return {
    name: "autometa-vitest-plugin",
    enforce: "pre",
    config(userConfig) {
      // Vitest starts its workers from this process: they inherit the run's id, so every test file reads one `run.id` (U1).
      shareRunId();
      return decoratorTarget(userConfig);
    },
    async configResolved(viteConfig) {
      projectRoot = viteConfig.root || process.cwd();
      // Fail early, and warm the cache: AM1001 when there is no config, AM1011 for a bad manifest.
      await getProject({ cwd: projectRoot });
    },
    configureServer(server) {
      // A file added or removed changes the lists of step files the project expands to.
      const refresh = () => clearProjectCache();
      server.watcher.on("add", refresh);
      server.watcher.on("unlink", refresh);
    },
    transform(code, id) {
      const cleanId = id.split("?", 1)[0] ?? id;

      if (!cleanId.endsWith(".feature")) {
        return;
      }

      return transformFeature(code, cleanId);
    },
  };
}

/**
 * What Vite's compiler is told to target when the project has not told it. Vite compiles a project's own TypeScript for
 * the server with `target: "esnext"`, and for that target esbuild leaves a standard decorator and an `accessor` field as
 * they are, which no version of Node reads: the step file fails to parse. Any target below decorators makes esbuild
 * lower them to plain JavaScript, whatever else the file holds; `es2022` is the newest that does and still leaves class
 * fields, private names and top-level `await` to Node. A target the project sets, or a project that turns the compiler
 * off, is left as it is.
 */
function decoratorTarget(userConfig: { readonly esbuild?: unknown }): { esbuild: { target: string } } | undefined {
  const esbuild = userConfig.esbuild;
  if (esbuild === false) {
    return undefined;
  }
  if (typeof esbuild === "object" && esbuild !== null && (esbuild as { target?: unknown }).target !== undefined) {
    return undefined;
  }
  return { esbuild: { target: "es2022" } };
}

/**
 * `value` as a literal in generated JavaScript. JSON.stringify quotes it; `<` (so `</script>` cannot end a script
 * element) and the line separators U+2028 and U+2029 are escaped too. The literal reads as the same value.
 */
const toCodeLiteral = (value: string): string =>
  JSON.stringify(value).replace(/[<\u2028\u2029]/gu, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

function normalizeSlashes(pathname: string): string {
  return pathname.replace(/\\/gu, "/");
}

/**
 * The module the generated code imports `loadFeature`, `execute` and `coordinateRunnerFeature` from:
 * `runtime` next to this file. An absolute path, so it resolves under pnpm's strict layout, where the
 * user's project does not list this package's own dependencies. The generated module imports nothing
 * else of Autometa's, so a project lists `@autometa/autometa`, this package and `vitest`.
 */
function locateRuntime(): string {
  const here = typeof __dirname === "string" ? __dirname : dirname(fileURLToPath(import.meta.url));
  for (const name of ["runtime.js", "runtime.cjs", "runtime.ts"]) {
    const candidate = join(here, name);
    if (existsSync(candidate)) {
      return normalizeSlashes(candidate);
    }
  }
  throw new Error(`[autometa] Cannot find the plugin's runtime module next to "${here}".`);
}

/** A specifier Vite resolves from the importing feature file: relative, forward slashes. */
function toImportSpecifier(absolute: string, importerDir: string): string {
  const fromImporter = normalizeSlashes(relative(importerDir, absolute));
  if (!fromImporter || isAbsolute(fromImporter) || /^[A-Za-z]:\//u.test(fromImporter)) {
    return absolute;
  }
  return fromImporter.startsWith("../") ? fromImporter : `./${fromImporter}`;
}
