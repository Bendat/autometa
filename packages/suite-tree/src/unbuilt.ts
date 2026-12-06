// The functions the types describe and a later slice implements (suite-tree.md section 12). Each one has its final
// signature, so a declaration written today compiles, and each one stops at the call with AM2501.
import { notYet } from "./errors";
import type {
  AnyNode,
  EnvShape,
  EnvSchema,
  FactoryWorld,
  FixtureDef,
  Need,
  OverrideDef,
  PackSteps,
  PackParamsOf,
  PackWorldOf,
  Requires,
  ResponseSlot,
  Scope,
  Slot,
  Spec,
  StepPack,
  StepWorld,
  ParamMap,
} from "./types";

// ---- slice 4: env
export function defineEnv<S extends EnvShape>(shape: S): EnvSchema<S>;
export function defineEnv(): never {
  throw notYet("env", "defineEnv(...)");
}

// ---- slice 2: state
export function slot<T>(): Slot<T>;
export function slot(): never {
  throw notYet("state", "slot<T>()");
}
export function response<T>(phrase: string): ResponseSlot<T>;
export function response(): never {
  throw notYet("state", "response<T>(phrase)");
}

// ---- slice 3: fixtures
/** `fixture(factory, { scope })`. `Sp` is the spec its factory's world was typed from (a phantom). */
export function fixture<Sp extends Spec, S extends Scope = "scenario", T = unknown>(
  factory: (world: FactoryWorld<Sp, S>) => T,
  options?: { scope: S }
): FixtureDef<Awaited<T>, S, Sp>;
export function fixture(): never {
  throw notYet("fixtures", "fixture(...)");
}
/** For package authors: the same, but the value sits at the top of the world (`http`, `page`). */
export function packageFixture<Sp extends Spec, S extends Scope = "scenario", T = unknown>(
  factory: (world: FactoryWorld<Sp, S>) => T,
  options?: { scope: S }
): FixtureDef<Awaited<T>, S, Sp, "top">;
export function packageFixture(): never {
  throw notYet("fixtures", "packageFixture(...)");
}
/** Replaces an inherited fixture (D-30). It keeps the inherited scope unless it names a wider one. */
export function override<Sp extends Spec, T = unknown>(
  factory: (world: FactoryWorld<Sp, "scenario">) => T
): OverrideDef<Awaited<T>, Sp, "inherit">;
export function override<Sp extends Spec, S extends Scope, T = unknown>(
  factory: (world: FactoryWorld<Sp, S>) => T,
  options: { scope: S }
): OverrideDef<Awaited<T>, Sp, S>;
export function override(): never {
  throw notYet("fixtures", "override(...)");
}

// ---- slice 5: step packs
export function need<T extends object>(): Need<T>;
export function need(): never {
  throw notYet("packs", "need<T>()");
}
/** A pack that names what it needs, for packs distributed as a package. */
export function defineStepPack<const N extends string, const R extends Requires = {}>(
  name: N,
  options: { requires?: R },
  register: (steps: PackSteps<PackWorldOf<R>, PackParamsOf<R>>) => void
): StepPack<N, PackWorldOf<R>, PackParamsOf<R>>;
/** A pack typed by an anchor node in your own suite: it needs whatever the anchor provides. */
export function defineStepPack<const N extends string, A extends AnyNode>(
  anchor: A,
  name: N,
  register: (steps: PackSteps<StepWorld<A["~spec"]>, ParamMap<A["~spec"]>>) => void
): StepPack<N, StepWorld<A["~spec"]>, ParamMap<A["~spec"]>>;
export function defineStepPack(): never {
  throw notYet("packs", "defineStepPack(...)");
}
