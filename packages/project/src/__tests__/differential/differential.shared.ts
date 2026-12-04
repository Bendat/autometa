import { resolve as resolvePath } from "node:path";

import { describe, expect, it } from "vitest";

import {
  AM2108,
  nodeIdOf,
  resolveProject,
  type ProjectModel,
  type StepKeyword,
} from "../../pure";
import { fixtures, type DifferentialFixture } from "./fixtures";
import {
  buildGroupIndex,
  inferFeatureRootDirectories,
  legacyVisibleSteps,
  resolveFeatureScope,
  type FileScope,
  type LegacyStep,
} from "./legacy-cli-scoping";

/**
 * The differential run for phase 3 of the project-model redesign: for each fixture project, the
 * CLI's old scoping code (a frozen copy in `legacy-cli-scoping.ts`) and `resolveProject` must put
 * every feature on the same node and give every node the same visible-step list. The one allowed
 * difference is the tie-break between equal-rank steps, which the last test lists.
 */


/**
 * Runs the differential comparison for one platform. `root` is the project root as a path of that
 * platform (`/work/project`, `D:\\work\\project`), and `platform` is what `process.platform` would
 * say. The oracle uses Node's `path` module, which the Windows spec swaps for `path.win32`, so the
 * Windows rules are checked on every machine.
 */
export const runDifferential = (PROJECT_ROOT: string, platform: string): void => {
  const legacyNodeId = (scope: FileScope): string =>
    scope.kind === "root"
      ? "root"
      : scope.kind === "group"
        ? scope.group
        : `${scope.group}/${scope.modulePath.join("/")}`;

  interface Run {
    readonly model: ProjectModel;
    /** The model's step ids, by registration position. */
    readonly stepIds: readonly string[];
    readonly legacySteps: readonly LegacyStep[];
    readonly options: (uri: string, tags: readonly string[] | undefined) => Parameters<typeof legacyVisibleSteps>[1];
    readonly legacyFeatureNode: (uri: string, tags: readonly string[] | undefined) => FileScope;
  }

  const run = (fixture: DifferentialFixture): Run => {
    const model = resolveProject({
      root: PROJECT_ROOT,
      config: { ...fixture.config, platform },
      features: fixture.features.map((feature) => ({
        uri: feature.uri,
        name: feature.uri,
        ...(feature.tags ? { tags: feature.tags } : {}),
      })),
      steps: fixture.steps.map((step) => ({
        keyword: "Given" as StepKeyword,
        expression: { kind: "cucumber" as const, source: step.expression },
        ...(step.file ? { source: { file: step.file } } : {}),
      })),
    });

    const legacySteps: LegacyStep[] = fixture.steps.map((step) => ({
      id: step.id,
      ...(step.file ? { source: { file: step.file } } : {}),
    }));
    const groupIndex = buildGroupIndex(fixture.config as never, PROJECT_ROOT);
    const hoistedFeatureRootsAbs = inferFeatureRootDirectories(fixture.config.roots.features, PROJECT_ROOT);

    const legacyFeatureNode = (uri: string, tags: readonly string[] | undefined): FileScope =>
      resolveFeatureScope({
        featureAbsPath: resolvePath(PROJECT_ROOT, uri),
        feature: { tags },
        groupIndex,
        hoistedFeatureRootsAbs,
        hoistedFeatureScopingMode: fixture.config.modules?.hoistedFeatures?.scope ?? "tag",
        hoistedFeatureScopingStrict: fixture.config.modules?.hoistedFeatures?.strict ?? true,
      });

    return {
      model,
      stepIds: Object.keys(model.steps),
      legacySteps,
      legacyFeatureNode,
      options: (uri, tags) => ({
        featureAbsPath: resolvePath(PROJECT_ROOT, uri),
        feature: { tags },
        cwd: PROJECT_ROOT,
        config: fixture.config,
        groupIndex,
        hoistedFeatureRootsAbs,
      }),
    };
  };

  /** The old step ids in order, translated to the model's ids by registration position. */
  const toModelIds = (fixture: DifferentialFixture, stepIds: readonly string[], steps: readonly LegacyStep[]): string[] =>
    steps.map((step) => {
      const position = fixture.steps.findIndex((candidate) => candidate.id === step.id);
      return stepIds[position] as string;
    });

  describe.each(fixtures.map((fixture) => [fixture.name, fixture] as const))("differential: %s", (_name, fixture) => {
    const result = run(fixture);
    const declaredIds = new Set(result.model.nodes.map((node) => node.id));

    it("derives distinct step ids in registration order", () => {
      expect(result.stepIds).toHaveLength(fixture.steps.length);
      expect(new Set(result.stepIds).size).toBe(fixture.steps.length);
    });

    describe.each(fixture.features.map((feature) => [feature.uri, feature] as const))("feature %s", (uri, feature) => {
      const model = result.model;
      const placed = model.features.find((candidate) => candidate.uri === uri);

      it("is placed on the node the old code chose", () => {
        expect(placed).toBeDefined();
        if (fixture.strictErrors?.includes(uri)) {
          expect(() => result.legacyFeatureNode(uri, feature.tags)).toThrow();
          expect(
            model.diagnostics.some((d) => d.code === AM2108 && d.severity === "error" && d.uri === uri)
          ).toBe(true);
          return;
        }

        const legacy = legacyNodeId(result.legacyFeatureNode(uri, feature.tags));
        if (declaredIds.has(legacy)) {
          expect(placed?.node).toBe(legacy);
          return;
        }

        // A @scope tag named a node the config does not declare: the model uses the nearest declared
        // ancestor, which sees the same steps, and says so with AM2108.
        expect(legacy.startsWith(`${placed?.node}/`) || placed?.node === "root").toBe(true);
        expect(model.diagnostics.some((d) => d.code === AM2108 && d.uri === uri)).toBe(true);
      });

      it("sees the same steps, in the same order, as the old code", () => {
        if (fixture.strictErrors?.includes(uri)) {
          return;
        }
        const legacy = legacyVisibleSteps(result.legacySteps, result.options(uri, feature.tags));
        const node = model.nodes.find((candidate) => candidate.id === placed?.node);
        expect(node?.visible.steps).toEqual(toModelIds(fixture, result.stepIds, legacy));
      });
    });

    it("gives every node the same visible steps as a probe feature in that node's folder", () => {
      for (const node of result.model.nodes) {
        const uri =
          node.id === "root"
            ? "probe-outside-every-group.feature"
            : node.dir === ""
              ? "probe.feature"
              : `${node.dir}/probe.feature`;
        // A group root above the project can swallow the whole project, leaving no folder for the root
        // node's probe. Then there is nothing to compare for the root.
        if (legacyNodeId(result.legacyFeatureNode(uri, undefined)) !== node.id) {
          expect(node.id).toBe("root");
          continue;
        }
        const legacy = legacyVisibleSteps(result.legacySteps, result.options(uri, undefined));
        expect(node.visible.steps, `node ${node.id}`).toEqual(toModelIds(fixture, result.stepIds, legacy));
      }
    });

    it("names nodes with the ids config module selection uses", () => {
      const group = fixture.config.modules?.groups ?? {};
      for (const [name, groupConfig] of Object.entries(group)) {
        expect(declaredIds.has(name)).toBe(true);
        for (const modulePath of (buildGroupIndex(fixture.config as never, PROJECT_ROOT).find((e) => e.group === name)
          ?.modulePaths ?? [])) {
          expect(declaredIds.has(nodeIdOf({ kind: "module", group: name, modulePath }))).toBe(true);
        }
        expect(groupConfig.root).toBeTruthy();
      }
      expect(result.model.nodes[0]?.id).toBe("root");
    });

    it("lists parents before their children", () => {
      const seen = new Set<string>();
      for (const node of result.model.nodes) {
        if (node.parent !== undefined) {
          expect(seen.has(node.parent), `${node.id} before its parent ${node.parent}`).toBe(true);
        }
        seen.add(node.id);
      }
    });
  });

  describe("differential: the tie-break change", () => {
    it("lists every feature where comparing ids as strings would have picked a different step order", () => {
      const changes: string[] = [];
      for (const fixture of fixtures) {
        const result = run(fixture);
        for (const feature of fixture.features) {
          if (fixture.strictErrors?.includes(feature.uri)) {
            continue;
          }
          const registration = legacyVisibleSteps(result.legacySteps, result.options(feature.uri, feature.tags));
          const byIdString = legacyVisibleSteps(result.legacySteps, {
            ...result.options(feature.uri, feature.tags),
            tieBreak: "id-string",
          });
          if (registration.map((s) => s.id).join() !== byIdString.map((s) => s.id).join()) {
            changes.push(feature.uri);
            // The model keeps registration order, so it agrees with the first list.
            const placed = result.model.features.find((candidate) => candidate.uri === feature.uri);
            const node = result.model.nodes.find((candidate) => candidate.id === placed?.node);
            expect(node?.visible.steps).toEqual(toModelIds(fixture, result.stepIds, registration));
          }
        }
      }
      // eslint-disable-next-line no-console -- the differential run reports what changed
      console.info(`tie-break: ${changes.length} feature(s) whose step order differs from the id-string order:`, changes);
      expect(changes.sort()).toEqual(
        fixtures.flatMap((fixture) => fixture.tieBreakChanges ?? []).sort()
      );
    });
  });
};
