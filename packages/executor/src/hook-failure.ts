import { getEventEmitter } from "@autometa/events";
import type { HookKind } from "@autometa/events";

import { formatSourceRef } from "./scope-lifecycle";

/** The hook of the process that failed: what a failure the host cannot attribute to a scenario is told about it. */
export interface FailedProcessHook {
  /** `afterAll` or `afterRun`: the hooks that end the process, which no scenario owns. */
  readonly kind: Extract<HookKind, "afterAll" | "afterRun">;
  /** The name the author gave the hook, when it has one. */
  readonly name?: string | undefined;
  /** Where the hook is written. */
  readonly source?: { readonly file?: string; readonly line?: number; readonly column?: number } | undefined;
}

/**
 * Tells the listeners that a hook of the process failed. A hook of a feature raises this itself when it fails; the
 * hooks that end the process (`AfterAll`, `AfterRun`) run when the host ends, outside any feature, so whatever runs
 * them reports it here. It is an `error` event of the `hook` phase with the hook as its descriptor and no scenario, the
 * same event a failing `AfterFeature` hook raises.
 */
export async function reportProcessHookFailure(error: unknown, hook: FailedProcessHook): Promise<void> {
  const source = formatSourceRef(hook.source);
  await getEventEmitter().errorRaised({
    error,
    phase: "hook",
    metadata: {
      hook: {
        kind: hook.kind,
        ...(hook.name ? { name: hook.name } : {}),
        ...(source ? { source } : {}),
      },
    },
  });
}
