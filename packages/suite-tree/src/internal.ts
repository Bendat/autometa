/**
 * NOT PUBLIC API. `@autometa/suite-tree/internal` exists only so `@autometa/http` can reach the step seam. Nothing
 * exported here carries a semver promise: it may change or disappear in any release, a patch included. Do not
 * import it from your own code.
 */
import type { NodeMeta, PackMeta, SlotRef } from "./registry";

/**
 * Internal seam between `@autometa/suite-tree` and `@autometa/http/steps` (and sibling Autometa packages).
 * Nothing here is re-exported from `@autometa/suite-tree` or `@autometa/core`.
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
  docStringInfo(): { readonly content: string; readonly mediaType?: string } | undefined;
  readResponseByPhrase(phrase: string): ResponsePhraseMatch | undefined;
  listResponsePhrases(): readonly string[];
}

interface InternalMaps {
  readonly stepContexts: WeakMap<object, InternalStepContext>;
  readonly packAttachHooks: WeakMap<object, PackAttachHook>;
  readonly packSlotRefs: WeakMap<PackMeta, ReadonlyMap<string, SlotRef>>;
}

// Single process-level holder so ESM and CJS copies share the same WeakMaps without placing symbols on worlds or packs.
const INTERNAL_MAPS_KEY = Symbol.for("@autometa/suite-tree/internal-maps");

function maps(): InternalMaps {
  const holder = globalThis as unknown as Record<symbol, InternalMaps | undefined>;
  let store = holder[INTERNAL_MAPS_KEY];
  if (store === undefined) {
    store = {
      stepContexts: new WeakMap<object, InternalStepContext>(),
      packAttachHooks: new WeakMap<object, PackAttachHook>(),
      packSlotRefs: new WeakMap<PackMeta, ReadonlyMap<string, SlotRef>>(),
    };
    holder[INTERNAL_MAPS_KEY] = store;
  }
  return store;
}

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
