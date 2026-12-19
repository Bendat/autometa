/**
 * Compile-time only: fails `tsc` when the schemas and the documented input types accept different configs. Nothing
 * imports this file, and it has no effect at run time.
 *
 * This compares values only. An optional key that exists on one side alone passes it, so `scripts/config-docs.spec.ts`
 * also compares the two sets of key paths, at every depth.
 */
import type { z } from "zod";

import type { ExecutorConfigInput, PartialExecutorConfigInput } from "./input-types";
import type { ExecutorConfigSchema, PartialExecutorConfigSchema } from "./schema";

/** `true` when each type accepts every value of the other, `never` when either does not. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

export const inputTypesMatchSchemas: [
  Same<ExecutorConfigInput, z.input<typeof ExecutorConfigSchema>>,
  Same<PartialExecutorConfigInput, z.input<typeof PartialExecutorConfigSchema>>,
] = [true, true];
