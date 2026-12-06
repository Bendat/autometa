/**
 * The RC builder's shapes, as far as the collector reads them. They are structural, so
 * `@autometa/project` needs no dependency on the runner or the scopes package: an environment is
 * recognised by what it can do, and a plan by what it holds.
 */

export interface RcSourceRef {
  readonly file?: string | undefined;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
}

export interface RcStep {
  readonly id: string;
  readonly keyword: string;
  readonly expression: string | RegExp;
  readonly source?: RcSourceRef | undefined;
}

export interface RcHook {
  readonly id: string;
  readonly type: string;
  readonly description?: string | undefined;
  readonly options?: {
    readonly tags?: readonly string[] | undefined;
    readonly order?: number | undefined;
  };
  readonly source?: RcSourceRef | undefined;
}

/**
 * What the project plan recorded for one feature: the id of the definition each step line is bound to
 * (`null` for none), as `@autometa/scopes` `RecordedBindings` has it. `source` is the manifest it came from.
 */
export interface RecordedBindings {
  readonly source?: string;
  readonly lines: {
    readonly [line: number]:
      | { readonly step: string | null }
      | { readonly rows: { readonly [text: string]: string | null }; readonly skipped?: readonly string[] }
      | { readonly unrecorded: true }
      | undefined;
  };
}

export interface RcScope {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly mode: string;
  readonly tags: readonly string[];
  readonly steps: readonly RcStep[];
  readonly hooks: readonly unknown[];
  readonly children: readonly RcScope[];
  readonly pending: boolean;
  /** On a feature scope: the bindings a worker executes instead of matching its steps (`@autometa/scopes` `RecordedBindings`). */
  readonly bindings?: RecordedBindings;
}

export interface RcPlan {
  readonly root: RcScope;
  readonly stepsById: ReadonlyMap<string, RcStep>;
  readonly hooksById: ReadonlyMap<string, RcHook>;
  readonly scopesById: ReadonlyMap<string, RcScope>;
  readonly worldFactory?: unknown;
  readonly parameterRegistry?: unknown;
}

/** A steps environment: what `CucumberRunner.steps()` and `runner.group(...).steps()` return. */
export interface RcEnvironment {
  getPlan(): RcPlan;
  readonly Given: unknown;
  readonly When: unknown;
  readonly Then: unknown;
}
