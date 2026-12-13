/**
 * What a run executes, as far as the project package reads it: the definitions, scopes, plan and environment a
 * feature runs against. They are structural, so `@autometa/project` needs no dependency on the runner or the scopes
 * package: an environment is recognised by what it can do, and a plan by what it holds. The suite tree's executor
 * builds them (see `tree-entry.ts`).
 */

export interface RunSourceRef {
  readonly file?: string | undefined;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
}

export interface RunStep {
  readonly id: string;
  readonly keyword: string;
  readonly expression: string | RegExp;
  readonly source?: RunSourceRef | undefined;
}

export interface RunHook {
  readonly id: string;
  readonly type: string;
  readonly description?: string | undefined;
  readonly options?: {
    readonly tags?: readonly string[] | undefined;
    readonly order?: number | undefined;
  };
  readonly source?: RunSourceRef | undefined;
}

/**
 * What the project plan recorded for one feature: the id of the definition each step line is bound to
 * (`null` for none), as `@autometa/scopes` `RecordedBindings` has it. `source` is the manifest it came from.
 */
export interface RecordedBindings {
  readonly source?: string;
  readonly lines: {
    readonly [line: number]:
      | { readonly step: string | null; readonly outOfScope?: { readonly code: "AM2103" | "AM2104"; readonly message: string } }
      | {
          readonly rows: { readonly [text: string]: string | null };
          readonly skipped?: readonly string[];
          readonly outOfScope?: { readonly [text: string]: { readonly code: "AM2103" | "AM2104"; readonly message: string } };
        }
      | { readonly unrecorded: true }
      | undefined;
  };
}

export interface RunScope {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly mode: string;
  readonly tags: readonly string[];
  readonly steps: readonly RunStep[];
  readonly hooks: readonly unknown[];
  readonly children: readonly RunScope[];
  readonly pending: boolean;
  /** On a feature scope: the bindings a worker executes instead of matching its steps (`@autometa/scopes` `RecordedBindings`). */
  readonly bindings?: RecordedBindings;
}

export interface RunPlan {
  readonly root: RunScope;
  readonly stepsById: ReadonlyMap<string, RunStep>;
  readonly hooksById: ReadonlyMap<string, RunHook>;
  readonly scopesById: ReadonlyMap<string, RunScope>;
  readonly worldFactory?: unknown;
  readonly parameterRegistry?: unknown;
}

/** The environment a feature runs in: what the suite tree's executor builds for the feature's node. */
export interface RunEnvironment {
  getPlan(): RunPlan;
  readonly Given: unknown;
  readonly When: unknown;
  readonly Then: unknown;
}
