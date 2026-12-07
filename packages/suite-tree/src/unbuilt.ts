// The functions the types describe and a later slice implements (suite-tree.md section 12). Each one has its final
// signature, so a declaration written today compiles, and each one stops at the call with AM2501.
import { notYet } from "./errors";
import type {
  AnyNode,
  EnvShape,
  EnvSchema,
  Need,
  PackSteps,
  PackParamsOf,
  PackWorldOf,
  Requires,
  StepPack,
  StepWorld,
  ParamMap,
} from "./types";

// ---- slice 4: env
export function defineEnv<S extends EnvShape>(shape: S): EnvSchema<S>;
export function defineEnv(): never {
  throw notYet("env", "defineEnv(...)");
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
