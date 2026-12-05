import { existsSync } from "node:fs";
import { resolve, isAbsolute, relative, dirname, extname, join } from "path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import type { Config } from "@autometa/config";
import { requireConfig } from "@autometa/project";
import { clearProjectCache, getProject } from "@autometa/project/runtime";
import jiti from "jiti";

const STEP_FALLBACK_GLOB = "**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}";
const FEATURE_FALLBACK_GLOB = "**/*.feature";

type ModuleDeclaration =
  | string
  | { readonly name: string; readonly submodules?: readonly ModuleDeclaration[] | undefined };

function flattenModuleDeclarations(
  declarations: readonly ModuleDeclaration[] | undefined,
  prefix: readonly string[] = []
): readonly (readonly string[])[] {
  if (!declarations || declarations.length === 0) {
    return [];
  }

  const results: string[][] = [];

  for (const entry of declarations) {
    if (typeof entry === "string") {
      const next = [...prefix, entry];
      results.push(next);
      continue;
    }

    const next = [...prefix, entry.name];
    results.push(next);

    const nested = flattenModuleDeclarations(entry.submodules ?? undefined, next);
    for (const path of nested) {
      results.push([...path]);
    }
  }

  const unique = new Map<string, readonly string[]>();
  for (const path of results) {
    unique.set(path.join("/"), path);
  }

  return Array.from(unique.values()).sort((a, b) => b.length - a.length);
}

function buildStepScopingData(resolvedConfig: unknown, configDir: string): unknown {
  const groups = (resolvedConfig as { modules?: { groups?: unknown } } | null)?.modules?.groups;
  if (!groups || typeof groups !== "object") {
    return null;
  }

  const entries = Object.entries(groups as Record<string, unknown>).map(([group, groupConfig]) => {
    const configRecord =
      groupConfig && typeof groupConfig === "object" ? (groupConfig as Record<string, unknown>) : {};
    const rootAbs = resolve(configDir, String(configRecord.root ?? ""));
    const modules = configRecord.modules;
    const modulePaths = Array.isArray(modules)
      ? flattenModuleDeclarations(modules as ModuleDeclaration[])
      : [];
    return { group, rootAbs, modulePaths };
  });

  return { groups: entries };
}

/** Options for the Autometa Vitest plugin. */
export interface AutometaPluginOptions {
  /**
   * Use the transform this plugin shipped before the project manifest: it reads the config in the
   * Vite process and lets `import.meta.glob` load every step file. Temporary, for one minor release.
   * The environment variable `AUTOMETA_VITEST_LEGACY=1` does the same.
   */
  readonly legacy?: boolean | undefined;
}

const legacyRequested = (options: AutometaPluginOptions, env: NodeJS.ProcessEnv): boolean =>
  options.legacy ?? /^(1|true|yes|on)$/iu.test(env.AUTOMETA_VITEST_LEGACY?.trim() ?? "");

export function autometa(options: AutometaPluginOptions = {}): Plugin {
  const legacy = legacyRequested(options, process.env);
  let autometaConfig: Config | undefined;
  let configPath: string | undefined;
  let projectRoot: string | undefined;

  const legacyTransform = (code: string, cleanId: string) => {
      if (!autometaConfig) {
        throw new Error("Autometa config not found");
      }

      const resolved = autometaConfig.resolve();
      const stepRoots = resolved.config.roots.steps;
      const configDir = configPath ? dirname(configPath) : projectRoot ?? process.cwd();
      const rootDir = projectRoot ?? process.cwd();
      // Vite resolves import.meta.glob specifiers relative to the importing module, which is this
      // feature file.
      const importerDir = dirname(isAbsolute(cleanId) ? cleanId : resolve(rootDir, cleanId));
      const stepGlobs = buildStepGlobs(stepRoots, {
        configDir,
        projectRoot: rootDir,
        importerDir,
      });
      if (stepGlobs.length === 0) {
        throw new Error(
          "Autometa config did not resolve any step files within the current project root."
        );
      }

      const eventGlobs = buildStepGlobs(resolved.config.events, {
        configDir,
        projectRoot: rootDir,
        importerDir,
      });

      const runtimeConfig = JSON.stringify(resolved.config);
      const stepScopingMode = resolved.config.modules?.stepScoping ?? "global";
      const hoistedFeatureScopingMode = resolved.config.modules?.hoistedFeatures?.scope ?? "tag";
      const hoistedFeatureScopingStrict = resolved.config.modules?.hoistedFeatures?.strict ?? true;

      // Group/module index data is useful even when step scoping is disabled,
      // since we may need it to select the correct steps environment.
      const groupIndexData = buildStepScopingData(resolved.config, configDir);
      const stepScopingData = stepScopingMode === "scoped" ? groupIndexData : null;
      const featureRootDirs = buildFeatureRootDirs(resolved.config.roots.features, {
        configDir,
        projectRoot: rootDir,
      });

      const featureFile = cleanId;
      // Relative feature path used for diagnostics (dry-run file:line output, pickle uri).
      const featureUri = normalizeSlashes(
        isAbsolute(featureFile) ? relative(rootDir, featureFile) : featureFile
      );

      return {
        code: String.raw`
            import { describe } from 'vitest';
            import { execute } from '@autometa/vitest-executor';
            import { coordinateRunnerFeature, CucumberRunner, STEPS_ENVIRONMENT_META } from '@autometa/runner';
            import { parseGherkin } from '@autometa/gherkin';
            import { relative as __pathRelative, resolve as __pathResolve, isAbsolute as __pathIsAbsolute } from 'node:path';

            const __AUTOMETA_STEP_SCOPING_MODE = ${JSON.stringify(stepScopingMode)};
            const __AUTOMETA_GROUP_INDEX = ${JSON.stringify(groupIndexData)};
            const __AUTOMETA_STEP_SCOPING = ${JSON.stringify(stepScopingData)};
            const __AUTOMETA_FEATURE_FILE = ${JSON.stringify(featureFile)};
            const __AUTOMETA_HOISTED_FEATURE_SCOPING_MODE = ${JSON.stringify(hoistedFeatureScopingMode)};
            const __AUTOMETA_HOISTED_FEATURE_SCOPING_STRICT = ${JSON.stringify(hoistedFeatureScopingStrict)};
            const __AUTOMETA_HOISTED_FEATURE_ROOTS = ${JSON.stringify(featureRootDirs)};

            const __AUTOMETA_EVENT_MODULES = ${eventGlobs.length > 0
              ? `import.meta.glob(${JSON.stringify(eventGlobs)}, { eager: true })`
              : "{}"};
            const stepModules = import.meta.glob(${JSON.stringify(stepGlobs)}, { eager: true });

            function collectCandidateModules(imported) {
              if (!imported || typeof imported !== 'object') {
                return [];
              }

              const modules = new Set();
              modules.add(imported);

              const exportedModules = imported.modules;
              if (Array.isArray(exportedModules)) {
                for (const entry of exportedModules) {
                  if (entry && typeof entry === 'object') {
                    modules.add(entry);
                  }
                }
              }

              const defaultExport = imported.default;
              if (Array.isArray(defaultExport)) {
                for (const entry of defaultExport) {
                  if (entry && typeof entry === 'object') {
                    modules.add(entry);
                  }
                }
              } else if (defaultExport && typeof defaultExport === 'object') {
                modules.add(defaultExport);
              }

              return Array.from(modules);
            }

            function isStepsEnvironment(candidate) {
              return Boolean(
                candidate &&
                typeof candidate === 'object' &&
                typeof candidate.coordinateFeature === 'function' &&
                typeof candidate.getPlan === 'function' &&
                typeof candidate.Given === 'function' &&
                typeof candidate.When === 'function' &&
                typeof candidate.Then === 'function'
              );
            }

            function extractStepsEnvironments(candidate) {
              const environments = [];

              if (!candidate || typeof candidate !== 'object') {
                return environments;
              }

              if (isStepsEnvironment(candidate)) {
                environments.push(candidate);
              }

              const stepsEnv = candidate.stepsEnvironment;
              if (isStepsEnvironment(stepsEnv)) {
                environments.push(stepsEnv);
              }

              const defaultExport = candidate.default;
              if (isStepsEnvironment(defaultExport)) {
                environments.push(defaultExport);
              }

              return environments;
            }

            function collectStepsEnvironments(modules) {
              const environments = new Set();
              for (const moduleExports of Object.values(modules)) {
                for (const candidate of collectCandidateModules(moduleExports)) {
                  for (const env of extractStepsEnvironments(candidate)) {
                    environments.add(env);
                  }
                }
              }
              return Array.from(environments);
            }

            function __normalizePathSegments(input) {
              return String(input).replace(/\\/g, '/').split('/').filter(Boolean);
            }

            function __startsWithSegments(haystack, needle) {
              if (needle.length > haystack.length) return false;
              for (let i = 0; i < needle.length; i += 1) {
                if (haystack[i] !== needle[i]) return false;
              }
              return true;
            }

            function __isUnderRoot(fileAbs, rootAbs) {
              const rel = rootAbs ? __pathRelative(String(rootAbs), String(fileAbs)) : '';
              return rel === '' || (!rel.startsWith('..') && !rel.startsWith('../') && !rel.startsWith('..\\'));
            }

            function __selectHoistedFeatureRoot(fileAbs) {
              if (!Array.isArray(__AUTOMETA_HOISTED_FEATURE_ROOTS) || __AUTOMETA_HOISTED_FEATURE_ROOTS.length === 0) {
                return undefined;
              }

              const absoluteFile = __pathIsAbsolute(String(fileAbs))
                ? String(fileAbs)
                : __pathResolve(process.cwd(), String(fileAbs));

              let best;
              for (const rootAbs of __AUTOMETA_HOISTED_FEATURE_ROOTS) {
                if (!rootAbs) continue;
                if (__isUnderRoot(absoluteFile, rootAbs)) {
                  if (!best || String(rootAbs).length > String(best).length) {
                    best = rootAbs;
                  }
                }
              }
              return best;
            }

            function __resolveHoistedDirectoryScope(fileAbs, groupIndexData) {
              if (!groupIndexData || !Array.isArray(groupIndexData.groups)) {
                return { kind: 'root' };
              }

              const rootAbs = __selectHoistedFeatureRoot(fileAbs);
              if (!rootAbs) {
                return { kind: 'root' };
              }

              const absoluteFile = __pathIsAbsolute(String(fileAbs))
                ? String(fileAbs)
                : __pathResolve(process.cwd(), String(fileAbs));

              const rel = __pathRelative(String(rootAbs), String(absoluteFile));
              const segments = __normalizePathSegments(rel);
              const dirSegments = segments.slice(0, -1);
              if (dirSegments.length === 0) {
                return { kind: 'root' };
              }

              const group = dirSegments[0];
              if (!group) {
                return { kind: 'root' };
              }

              const groupEntry = groupIndexData.groups.find((entry) => entry && entry.group === group);
              if (!groupEntry) {
                if (__AUTOMETA_HOISTED_FEATURE_SCOPING_STRICT) {
                  throw new Error(
                    '[autometa] Feature "' +
                      absoluteFile +
                      '" is under "' +
                      rootAbs +
                      '" and implies group "' +
                      group +
                      '", but "' +
                      group +
                      '" is not declared in config.modules.groups.'
                  );
                }
                return { kind: 'root' };
              }

              const moduleSegments = dirSegments.slice(1);
              if (moduleSegments.length === 0) {
                return { kind: 'group', group };
              }

              const modulePaths = groupEntry.modulePaths || [];
              for (const modulePath of modulePaths) {
                if (__startsWithSegments(moduleSegments, modulePath)) {
                  return { kind: 'module', group, modulePath };
                }
              }

              if (__AUTOMETA_HOISTED_FEATURE_SCOPING_STRICT) {
                throw new Error(
                  '[autometa] Feature "' +
                    absoluteFile +
                    '" is under "' +
                    rootAbs +
                    '" and implies module "' +
                    group +
                    ':' +
                    moduleSegments.join(':') +
                    '", but no matching module is declared in config.modules.groups.' +
                    group +
                    '.modules.'
                );
              }

              return { kind: 'group', group };
            }

            function __resolveFileScope(fileAbs) {
              if (!__AUTOMETA_GROUP_INDEX || !__AUTOMETA_GROUP_INDEX.groups) {
                return { kind: 'root' };
              }
              if (String(fileAbs).startsWith('node:')) {
                return { kind: 'root' };
              }

              const absoluteFile = __pathIsAbsolute(String(fileAbs))
                ? String(fileAbs)
                : __pathResolve(process.cwd(), String(fileAbs));

              for (const entry of __AUTOMETA_GROUP_INDEX.groups) {
                const rootAbs = entry.rootAbs;
                const rel = rootAbs ? __pathRelative(rootAbs, absoluteFile) : '';
                if (rel === '' || (!rel.startsWith('..') && !rel.startsWith('../') && !rel.startsWith('..\\'))) {
                  const segments = __normalizePathSegments(rel);
                  const modulePaths = entry.modulePaths || [];
                  for (const modulePath of modulePaths) {
                    if (__startsWithSegments(segments, modulePath)) {
                      return { kind: 'module', group: entry.group, modulePath };
                    }
                  }
                  return { kind: 'group', group: entry.group };
                }
              }
              return { kind: 'root' };
            }

            function __parseScopeOverrideTag(tags) {
              if (!Array.isArray(tags)) return undefined;
              for (const tag of tags) {
                const match = String(tag).match(/^@scope(?::|=|\()(.+?)(?:\))?$/u);
                if (!match) continue;
                const raw = String(match[1] ?? '').trim();
                if (!raw) continue;
                const normalized = raw.replace(/\//g, ':');
                const parts = normalized.split(':').filter(Boolean);
                const group = parts[0];
                const rest = parts.slice(1);
                if (!group) continue;
                return rest.length > 0 ? { group, modulePath: rest } : { group };
              }
              return undefined;
            }

            function __resolveFeatureScope(feature) {
              const override = __parseScopeOverrideTag(feature.tags);
              const fileScope = __resolveFileScope(__AUTOMETA_FEATURE_FILE);
              const inferred = (() => {
                if (fileScope.kind !== 'root') {
                  return fileScope;
                }
                if (__AUTOMETA_HOISTED_FEATURE_SCOPING_MODE !== 'directory') {
                  return fileScope;
                }
                return __resolveHoistedDirectoryScope(__AUTOMETA_FEATURE_FILE, __AUTOMETA_GROUP_INDEX);
              })();

              if (override) {
                if (override.modulePath && override.modulePath.length > 0) {
                  return { kind: 'module', group: override.group, modulePath: override.modulePath };
                }

                // Treat @scope(<group>) as "belongs to group", not an instruction to
                // downgrade a module-scoped feature (inferred from the file path).
                if (inferred.kind === 'module' && inferred.group === override.group) {
                  return inferred;
                }
                if (inferred.kind === 'group' && inferred.group === override.group) {
                  return inferred;
                }

                return { kind: 'group', group: override.group };
              }

              return inferred;
            }

            function __inferEnvironmentGroup(environment) {
              const meta = environment && typeof environment === 'object'
                ? environment[STEPS_ENVIRONMENT_META]
                : undefined;
              if (meta && typeof meta === 'object') {
                if (meta.kind === 'group' && typeof meta.group === 'string' && meta.group.trim().length > 0) {
                  return { kind: 'group', group: meta.group };
                }
                if (meta.kind === 'root') {
                  return { kind: 'root' };
                }
              }

              const plan = environment.getPlan();
              const groups = new Set();
              for (const def of plan.stepsById.values()) {
                const file = def && def.source ? def.source.file : undefined;
                if (!file) continue;
                const scope = __resolveFileScope(file);
                if (scope.kind === 'group' || scope.kind === 'module') {
                  groups.add(scope.group);
                  if (groups.size > 1) return { kind: 'ambiguous' };
                }
              }
              const only = Array.from(groups.values())[0];
              return only ? { kind: 'group', group: only } : { kind: 'root' };
            }

            function selectStepsEnvironment(environments, feature) {
              if (!Array.isArray(environments) || environments.length === 0) {
                return undefined;
              }
              if (environments.length === 1) {
                return environments[0];
              }

              const featureScope = __resolveFeatureScope(feature);
              const indexed = environments
                .map((env) => ({ env, inferred: __inferEnvironmentGroup(env) }))
                .filter((entry) => entry.inferred.kind !== 'ambiguous');

              if (featureScope.kind === 'root') {
                const root = indexed.find((entry) => entry.inferred.kind === 'root');
                return (root ? root.env : indexed[0]?.env) ?? environments[0];
              }

              const match = indexed.find((entry) => entry.inferred.kind === 'group' && entry.inferred.group === featureScope.group);
              return match ? match.env : undefined;
            }

            function isScenario(element) {
              return Boolean(
                element &&
                typeof element === 'object' &&
                'steps' in element &&
                !('exampleGroups' in element) &&
                !('elements' in element)
              );
            }

            function isScenarioOutline(element) {
              return Boolean(
                element &&
                typeof element === 'object' &&
                'steps' in element &&
                'exampleGroups' in element
              );
            }

            function isRule(element) {
              return Boolean(
                element &&
                typeof element === 'object' &&
                'elements' in element &&
                Array.isArray(element.elements)
              );
            }

            function createFeatureScopePlan(feature, basePlan) {
              const allSteps = Array.from(basePlan.stepsById.values());

              function normalizePathSegments(input) {
                return String(input).replace(/\\/g, '/').split('/').filter(Boolean);
              }

              function startsWithSegments(haystack, needle) {
                if (needle.length > haystack.length) return false;
                for (let i = 0; i < needle.length; i += 1) {
                  if (haystack[i] !== needle[i]) return false;
                }
                return true;
              }

              function resolveFileScope(fileAbs) {
                if (!__AUTOMETA_STEP_SCOPING || !__AUTOMETA_STEP_SCOPING.groups) {
                  return { kind: 'root' };
                }
                if (String(fileAbs).startsWith('node:')) {
                  return { kind: 'root' };
                }

                const absoluteFile = __pathIsAbsolute(String(fileAbs))
                  ? String(fileAbs)
                  : __pathResolve(process.cwd(), String(fileAbs));

                for (const entry of __AUTOMETA_STEP_SCOPING.groups) {
                  const rootAbs = entry.rootAbs;
                  const rel = rootAbs ? __pathRelative(rootAbs, absoluteFile) : '';
                  if (rel === '' || (!rel.startsWith('..') && !rel.startsWith('../') && !rel.startsWith('..\\'))) {
                    const segments = normalizePathSegments(rel);
                    const modulePaths = entry.modulePaths || [];
                    for (const modulePath of modulePaths) {
                      if (startsWithSegments(segments, modulePath)) {
                        return { kind: 'module', group: entry.group, modulePath };
                      }
                    }
                    return { kind: 'group', group: entry.group };
                  }
                }
                return { kind: 'root' };
              }

              function parseScopeOverrideTag(tags) {
                if (!Array.isArray(tags)) return undefined;
                for (const tag of tags) {
                  const match = String(tag).match(/^@scope(?::|=|\()(.+?)(?:\))?$/u);
                  if (!match) continue;
                  const raw = String(match[1] ?? '').trim();
                  if (!raw) continue;
                  const normalized = raw.replace(/\//g, ':');
                  const parts = normalized.split(':').filter(Boolean);
                  const group = parts[0];
                  const rest = parts.slice(1);
                  if (!group) continue;
                  return rest.length > 0 ? { group, modulePath: rest } : { group };
                }
                return undefined;
              }

              function resolveFeatureScope() {
                const override = parseScopeOverrideTag(feature.tags);
                const fileScope = resolveFileScope(__AUTOMETA_FEATURE_FILE);
                const inferred = (() => {
                  if (fileScope.kind !== 'root') {
                    return fileScope;
                  }
                  if (__AUTOMETA_HOISTED_FEATURE_SCOPING_MODE !== 'directory') {
                    return fileScope;
                  }
                  return __resolveHoistedDirectoryScope(__AUTOMETA_FEATURE_FILE, __AUTOMETA_STEP_SCOPING);
                })();

                if (override) {
                  if (override.modulePath && override.modulePath.length > 0) {
                    return { kind: 'module', group: override.group, modulePath: override.modulePath };
                  }

                  // Treat @scope(<group>) as "belongs to group", not an instruction to
                  // downgrade a module-scoped feature (inferred from the file path).
                  if (inferred.kind === 'module' && inferred.group === override.group) {
                    return inferred;
                  }
                  if (inferred.kind === 'group' && inferred.group === override.group) {
                    return inferred;
                  }

                  return { kind: 'group', group: override.group };
                }

                return inferred;
              }

              function isVisibleStepScope(stepScope, featureScope) {
                if (featureScope.kind === 'root') {
                  return stepScope.kind === 'root';
                }
                if (featureScope.kind === 'group') {
                  if (stepScope.kind === 'root') return true;
                  return stepScope.kind === 'group' && stepScope.group === featureScope.group;
                }
                // module
                if (stepScope.kind === 'root') return true;
                if (stepScope.kind === 'group') return stepScope.group === featureScope.group;
                if (stepScope.kind === 'module') {
                  return stepScope.group === featureScope.group && startsWithSegments(featureScope.modulePath, stepScope.modulePath);
                }
                return false;
              }

              function stepScopeRank(scope) {
                if (scope.kind === 'module') return 200 + (scope.modulePath ? scope.modulePath.length : 0);
                if (scope.kind === 'group') return 100;
                return 0;
              }

              const useScopedSteps = __AUTOMETA_STEP_SCOPING_MODE === 'scoped' && __AUTOMETA_STEP_SCOPING && __AUTOMETA_STEP_SCOPING.groups;
              const featureVisibilityScope = useScopedSteps ? resolveFeatureScope() : { kind: 'root' };
              const visibleSteps = useScopedSteps
                ? allSteps
                    .filter((definition) => {
                      const file = definition && definition.source ? definition.source.file : undefined;
                      const scope = file ? resolveFileScope(file) : { kind: 'root' };
                      return isVisibleStepScope(scope, featureVisibilityScope);
                    })
                    // Equal-rank definitions keep registration order (the order of
                    // basePlan.stepsById). Ids are "step-<n>" strings, which do not compare
                    // numerically: "step-10" sorts before "step-9".
                    .map((definition, index) => {
                      const file = definition && definition.source ? definition.source.file : undefined;
                      const scope = file ? resolveFileScope(file) : { kind: 'root' };
                      return { definition, index, rank: stepScopeRank(scope) };
                    })
                    .sort((a, b) => b.rank - a.rank || a.index - b.index)
                    .map((entry) => entry.definition)
                : allSteps;

              const scopedStepsById = useScopedSteps
                ? (() => {
                    const allowed = new Set(visibleSteps.map((s) => s.id));
                    const next = new Map();
                    for (const [id, def] of basePlan.stepsById.entries()) {
                      if (allowed.has(id)) next.set(id, def);
                    }
                    return next;
                  })()
                : basePlan.stepsById;
              const featureChildren = [];
              const scopesById = new Map(basePlan.scopesById);

              for (const element of feature.elements ?? []) {
                if (isScenario(element) || isScenarioOutline(element)) {
                  const scenarioScope = {
                    id: element.id ?? element.name,
                    kind: isScenarioOutline(element) ? 'scenarioOutline' : 'scenario',
                    name: element.name,
                    mode: 'default',
                    tags: element.tags ?? [],
                    steps: visibleSteps,
                    hooks: [],
                    children: [],
                    pending: false,
                  };
                  featureChildren.push(scenarioScope);
                  scopesById.set(scenarioScope.id, scenarioScope);
                  continue;
                }

                if (isRule(element)) {
                  const ruleChildren = [];
                  for (const ruleElement of element.elements ?? []) {
                    if (isScenario(ruleElement) || isScenarioOutline(ruleElement)) {
                      const scenarioScope = {
                        id: ruleElement.id ?? ruleElement.name,
                        kind: isScenarioOutline(ruleElement) ? 'scenarioOutline' : 'scenario',
                        name: ruleElement.name,
                        mode: 'default',
                        tags: ruleElement.tags ?? [],
                        steps: visibleSteps,
                        hooks: [],
                        children: [],
                        pending: false,
                      };
                      ruleChildren.push(scenarioScope);
                      scopesById.set(scenarioScope.id, scenarioScope);
                    }
                  }

                  const ruleScope = {
                    id: element.id ?? element.name,
                    kind: 'rule',
                    name: element.name,
                    mode: 'default',
                    tags: element.tags ?? [],
                    steps: visibleSteps,
                    hooks: [],
                    children: ruleChildren,
                    pending: false,
                  };
                  featureChildren.push(ruleScope);
                  scopesById.set(ruleScope.id, ruleScope);
                }
              }

              const featureScope = {
                id: feature.uri ?? feature.name,
                kind: 'feature',
                name: feature.name,
                mode: 'default',
                tags: feature.tags ?? [],
                steps: visibleSteps,
                hooks: [],
                children: featureChildren,
                pending: false,
              };

              const existingRoot = basePlan.root;
              const updatedRoot = {
                ...existingRoot,
                children: [...existingRoot.children, featureScope],
              };

              scopesById.set(featureScope.id, featureScope);
              scopesById.set(updatedRoot.id, updatedRoot);

              const scopePlan = {
                root: updatedRoot,
                stepsById: scopedStepsById,
                hooksById: basePlan.hooksById,
                scopesById,
              };

              if (basePlan.worldFactory) {
                scopePlan.worldFactory = basePlan.worldFactory;
              }

              if (basePlan.parameterRegistry) {
                scopePlan.parameterRegistry = basePlan.parameterRegistry;
              }

              return scopePlan;
            }

            const gherkin = ${JSON.stringify(code)};
            const feature = parseGherkin(gherkin);
            if (!feature.uri) {
              feature.uri = ${JSON.stringify(featureUri)};
            }
            const environments = collectStepsEnvironments(stepModules);
            const steps = selectStepsEnvironment(environments, feature);

            if (!steps) {
              throw new Error('AM2112: Autometa could not find a steps environment for this feature. If you are using per-group environments, ensure each group exports a steps environment ("stepsEnvironment" or default export) under the configured step roots.');
            }

            CucumberRunner.setSteps(steps);

            describe(feature.name, () => {
              const basePlan = steps.getPlan();
              const scopedPlan = createFeatureScopePlan(feature, basePlan);
              const { plan, adapter } = coordinateRunnerFeature({
                feature,
                environment: steps,
                config: ${runtimeConfig},
                plan: scopedPlan
              });

              execute({ plan, adapter, config: ${runtimeConfig} });
            });
          `,
        map: null,
      };
  };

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
        return `${JSON.stringify(absolute)}: () => import(${JSON.stringify(
          toImportSpecifier(absolute, importerDir)
        )})`;
      })
      .join(",\n              ");

    return {
      code: String.raw`
            import { describe } from 'vitest';
            import { execute } from '@autometa/vitest-executor';
            import { coordinateRunnerFeature, CucumberRunner } from '@autometa/runner';
            import { loadFeature } from ${JSON.stringify(locateRuntime())};

            const __AUTOMETA_LOADERS = {
              ${loaders}
            };

            const __entry = await loadFeature({
              feature: ${JSON.stringify(featureFile)},
              source: ${JSON.stringify(code)},
              cwd: ${JSON.stringify(normalizeSlashes(rootDir))},
              loaders: __AUTOMETA_LOADERS,
            });

            CucumberRunner.setSteps(__entry.environment);

            describe(__entry.feature.name, () => {
              const { plan, adapter } = coordinateRunnerFeature({
                feature: __entry.feature,
                environment: __entry.environment,
                config: __entry.config,
                plan: __entry.plan
              });

              execute({ plan, adapter, config: __entry.config });
            });
          `,
      map: null,
    };
  };

  return {
    name: "autometa-vitest-plugin",
    enforce: "pre",
    async configResolved(viteConfig) {
      projectRoot = viteConfig.root || process.cwd();
      if (legacy) {
        const loaded = await loadAutometaConfig(projectRoot);
        autometaConfig = loaded.config;
        configPath = loaded.path;
        return;
      }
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

      return legacy ? legacyTransform(code, cleanId) : transformFeature(code, cleanId);
    },
  };
}

interface StepGlobOptions {
  readonly configDir: string;
  readonly projectRoot: string;
  /** Folder of the module that holds the generated import.meta.glob calls. */
  readonly importerDir?: string;
}

function buildFeatureRootDirs(
  entries: readonly string[] | undefined,
  options: StepGlobOptions
): string[] {
  if (!entries || entries.length === 0) {
    return [];
  }

  const roots = new Set<string>();
  for (const entry of entries) {
    const normalized = entry.trim();
    if (!normalized) {
      continue;
    }

    for (const candidate of toPatterns(normalized, FEATURE_FALLBACK_GLOB)) {
      const base = inferGlobBaseDirectory(candidate);
      const absolute = isAbsolute(base)
        ? normalizeSlashes(base)
        : normalizeSlashes(resolve(options.configDir, base));
      roots.add(absolute.replace(/\/+$/u, ""));
    }
  }

  return Array.from(roots).sort((a, b) => b.length - a.length);
}

function buildStepGlobs(
  entries: readonly string[] | undefined,
  options: StepGlobOptions
): string[] {
  if (!entries || entries.length === 0) {
    return [];
  }

  const patterns = new Set<string>();
  for (const entry of entries) {
    const normalized = entry.trim();
    if (!normalized) {
      continue;
    }

    for (const candidate of toPatterns(normalized, STEP_FALLBACK_GLOB)) {
      const absolute = isAbsolute(candidate)
        ? normalizeSlashes(candidate)
        : normalizeSlashes(resolve(options.configDir, candidate));
      const rootRelative = toViteGlobSpecifier(absolute, options.projectRoot, options.importerDir);
      patterns.add(rootRelative);
    }
  }

  return Array.from(patterns);
}

function toPatterns(entry: string, fallbackGlob: string): string[] {
  if (hasGlobMagic(entry) || hasFileExtension(entry)) {
    return [entry];
  }
  return [appendGlob(entry, fallbackGlob)];
}

function inferGlobBaseDirectory(pattern: string): string {
  const normalized = normalizeSlashes(pattern).replace(/^!/u, "");

  for (let i = 0; i < normalized.length; i += 1) {
    if (!hasGlobMagic(normalized[i] ?? "")) {
      continue;
    }

    const prefix = normalized.slice(0, i);
    const lastSlash = prefix.lastIndexOf("/");
    if (lastSlash <= 0) {
      return ".";
    }
    const base = prefix.slice(0, lastSlash);
    return base || ".";
  }

  if (hasFileExtension(normalized)) {
    return dirname(normalized);
  }

  return normalized || ".";
}

function hasGlobMagic(input: string): boolean {
  return /[*?{}()[\]!,@+]/u.test(input);
}

function hasFileExtension(input: string): boolean {
  const normalized = normalizeSlashes(input);
  const trimmed = normalized === "/" ? normalized : normalized.replace(/\/+$/u, "");
  if (!trimmed || trimmed === "." || trimmed === "..") {
    return false;
  }
  return Boolean(extname(trimmed));
}

function appendGlob(entry: string, glob: string): string {
  const normalized = normalizeSlashes(entry);
  const trimmed = normalized === "/" ? normalized : normalized.replace(/\/+$/u, "");
  if (!trimmed || trimmed === ".") {
    return glob;
  }
  if (trimmed === "/") {
    return `/${glob}`;
  }
  return `${trimmed}/${glob}`;
}

/**
 * Turn an absolute glob into a specifier Vite's import.meta.glob resolves correctly.
 *
 * Vite resolves a leading-slash specifier against its own root, so `/repo/steps/**` would search
 * `<viteRoot>/repo/steps/**`. Inside the root we emit a root-relative `/sub/**`; outside it we
 * emit a path relative to the importing module (`../steps/**`), which Vite resolves from that
 * module's folder.
 */
function toViteGlobSpecifier(pattern: string, rootDir: string, importerDir?: string): string {
  const normalizedRoot = normalizeSlashes(rootDir);
  const normalizedPattern = normalizeSlashes(pattern);
  let relativePattern = normalizeSlashes(relative(normalizedRoot, normalizedPattern));

  if (!relativePattern || relativePattern === ".") {
    relativePattern = "";
  }

  if (relativePattern && !relativePattern.startsWith("..") && !isAbsolute(relativePattern)) {
    return ensureGlobPrefix(relativePattern);
  }

  if (importerDir) {
    const fromImporter = normalizeSlashes(relative(normalizeSlashes(importerDir), normalizedPattern));
    if (fromImporter && !isAbsolute(fromImporter)) {
      return fromImporter.startsWith("../") ? fromImporter : `./${fromImporter}`;
    }
  }

  return ensureGlobPrefix(relativePattern || normalizedPattern);
}

function ensureGlobPrefix(pattern: string): string {
  if (/^[A-Za-z]:\//u.test(pattern)) {
    return pattern;
  }
  if (pattern.startsWith("/")) {
    return pattern;
  }
  return `/${pattern.replace(/^\/+/, "")}`;
}

function normalizeSlashes(pathname: string): string {
  return pathname.replace(/\\/gu, "/");
}

async function loadAutometaConfig(root: string): Promise<{ config: Config; path: string }> {
  // Discovery is shared with the CLI and the other runners: AUTOMETA_CONFIG, then an upward search
  // from the Vite root. Throws a ProjectError (AM1001) when there is no config.
  const found = requireConfig({ cwd: root });
  const _jiti = jiti(found.dir, { interopDefault: true });

  try {
    const mod = _jiti(found.path);
    const config = mod.default || mod;

    if (isConfig(config)) {
      return { config, path: found.path };
    }
  } catch (error: unknown) {
    console.error(`Error loading config at ${found.path}:`, error);
    throw error;
  }
  throw new Error(`Found config at ${found.path} but it does not export a Config instance.`);
}

function isConfig(config: unknown): config is Config {
  return (
    typeof config === "object" &&
    config !== null &&
    "resolve" in config &&
    typeof (config as Config).resolve === "function" &&
    "current" in config &&
    typeof (config as Config).current === "function"
  );
}

/**
 * The module the generated code imports `loadFeature` from: `runtime` next to this file. An
 * absolute path, so it resolves under pnpm's strict layout, where the user's project does not
 * list this package's own dependencies.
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
