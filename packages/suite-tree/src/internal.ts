/**
 * NOT PUBLIC API. `@autometa/suite-tree/internal` exists only so `@autometa/http` can reach the step seam, and
 * `@autometa/cli` what its commands read of the tree. Nothing
 * exported here carries a semver promise: it may change or disappear in any release, a patch included. Do not
 * import it from your own code.
 */
import { sharedState } from "@autometa/errors";
import { captureCallSite, type SourceRef } from "@autometa/scopes";

import type { NodeMeta, PackMeta, SlotRef } from "./registry";

/**
 * Internal seam between `@autometa/suite-tree` and `@autometa/http/steps` (and sibling Autometa packages).
 * Nothing here is re-exported from `@autometa/suite-tree` or `@autometa/autometa`.
 *
 * @internal
 */
export interface PackAttachContext {
  readonly node: string;
  readonly envKeys: readonly string[];
  readonly matchers: readonly string[];
}

/** @internal */
export type PackAttachHook = (context: PackAttachContext) => void;

/** @internal */
export interface ResponsePhraseMatch {
  readonly value: unknown;
  readonly phrase: string;
  readonly slotName: string;
  readonly owner: string;
  readonly isPack: boolean;
}

/** @internal */
export interface InternalStepContext {
  readonly node: string;
  readonly chain: readonly NodeMeta[];
  readonly featureChain: readonly NodeMeta[];
  readonly raw: object;
  readonly assertionMode: "hard" | "soft";
  fail(message: string): void;
  resolveFixture(name: string, space?: "top" | "app"): Promise<unknown>;
  /**
   * Waits for the asynchronous fixtures `source` names, for a function a library calls with the world: a handler's own
   * text cannot name them. `undefined` when the suite has no fixtures to wait for.
   */
  prepareFixtures(source: (...args: never[]) => unknown): Promise<void> | undefined;
  docStringInfo(): { readonly content: string; readonly mediaType?: string } | undefined;
  readResponseByPhrase(phrase: string): ResponsePhraseMatch | undefined;
  listResponsePhrases(): readonly string[];
}

interface InternalMaps {
  readonly stepContexts: WeakMap<object, InternalStepContext>;
  readonly packAttachHooks: WeakMap<object, PackAttachHook>;
  readonly packSlotRefs: WeakMap<PackMeta, ReadonlyMap<string, SlotRef>>;
}

// Shared state (D-114), so ESM and CJS copies share the same WeakMaps without placing symbols on worlds or packs.
const internalMaps = sharedState<InternalMaps>("@autometa/suite-tree/internal-maps", 1, "@autometa/suite-tree");

const maps = (): InternalMaps =>
  internalMaps.getOrCreate(() => ({
    stepContexts: new WeakMap<object, InternalStepContext>(),
    packAttachHooks: new WeakMap<object, PackAttachHook>(),
    packSlotRefs: new WeakMap<PackMeta, ReadonlyMap<string, SlotRef>>(),
  }));

/** @internal */
export function setStepContext(world: object, context: InternalStepContext): void {
  maps().stepContexts.set(world, context);
}

/** @internal */
export function getStepContext(world: unknown): InternalStepContext | undefined {
  if (typeof world !== "object" || world === null) {
    return undefined;
  }
  return maps().stepContexts.get(world);
}

/** @internal */
export function registerPackAttachHook(pack: object, hook: PackAttachHook): void {
  maps().packAttachHooks.set(pack, hook);
}

/** @internal */
export function getPackAttachHook(pack: unknown): PackAttachHook | undefined {
  if (typeof pack !== "object" || pack === null) {
    return undefined;
  }
  return maps().packAttachHooks.get(pack);
}

/** @internal */
export function registerPackSlotRefs(meta: PackMeta, refs: ReadonlyMap<string, SlotRef>): void {
  maps().packSlotRefs.set(meta, refs);
}

/** @internal */
export function getPackSlotRefs(meta: PackMeta): ReadonlyMap<string, SlotRef> | undefined {
  return maps().packSlotRefs.get(meta);
}

/**
 * Where a library's own code was called from: the first frame that is not a file of `library` (found by the owning package's
 * name, so it is the same for the workspace's source, a build and an installed copy) and not Autometa's registering packages.
 * A package that turns the project's declarations into steps, such as `@autometa/http`'s `defineHttpSteps`, calls this once
 * where the project called it, and hands the answer to the tree with {@link withStepSource}.
 *
 * @internal
 */
export function captureSourceOutside(library: string): SourceRef | undefined {
  return captureCallSite({ through: [library] });
}

// A module variable and not shared state: it is set and read inside one synchronous call, and the writer (a package's call to
// `withStepSource`) and the reader (`defineStepPack`) are reached through the same copy of this package, as a package's own
// imports of it always are.
let stepSourceInEffect: SourceRef | undefined;

/**
 * Runs `define` (a `defineStepPack` call, which registers its steps before it returns) so that each step it registers has
 * `source` as its location, and not the first frame outside the registering packages, which for a library that registers
 * on the project's behalf is a line of the library. `undefined` leaves the steps their own location.
 *
 * @internal
 */
export function withStepSource<T>(source: SourceRef | undefined, define: () => T): T {
  const outer = stepSourceInEffect;
  stepSourceInEffect = source;
  try {
    return define();
  } finally {
    stepSourceInEffect = outer;
  }
}

/** The location a library handed to {@link withStepSource}, while its `define` runs. */
export function readStepSourceInEffect(): SourceRef | undefined {
  return stepSourceInEffect;
}

export type { SourceRef };

export { defineContextMatcher, type ContextMatcherContext } from "./define";

export { currentVirtualUser, runAsVirtualUser } from "./virtual-user";
export { teardownFailuresOf } from "./teardown-failure";
export type { TeardownOrigin } from "./teardown-failure";
export { inTeardownOf, watchTeardown, type TeardownPlace, type TeardownWatch } from "./teardown-progress";
export { envOutcome } from "./env-runtime";
export type { EnvOutcome, EnvOutcomeInput } from "./env-runtime";

/**
 * The wording of an unknown-key refusal (D-104), for a package that words its own refusal the same way (`@autometa/http`
 * refuses with AM4501). `nearestKey` gives the known key a typo is near, `joinList` writes `a, b and c`.
 *
 * @internal
 */
export { list as joinList, nearestKey } from "./unknown-keys";
