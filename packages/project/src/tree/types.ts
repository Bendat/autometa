/**
 * The suite tree's shapes, as far as the collector reads them. They are structural, so `@autometa/project`
 * needs no dependency on `@autometa/suite-tree`: the registry is found by a registered symbol, the way the
 * builder's environments are found by theirs.
 */

export interface TreeSourceRef {
  readonly file?: string | undefined;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
}

export interface TreeParameterType {
  readonly name: string;
  readonly regexp: readonly RegExp[];
  readonly transformer: (this: unknown, ...groups: string[]) => unknown;
}

export interface TreeNodeMeta {
  readonly kind: "root" | "group" | "module";
  readonly name: string;
  /** `root`, `admin-api` or `admin-api/contract-repair`: the same id the project model uses. */
  readonly path: string;
  readonly parent: TreeNodeMeta | undefined;
  readonly own: {
    readonly parameterTypes: readonly TreeParameterType[];
    readonly tableTypes: readonly { readonly name: string }[];
    readonly docStringTypes: readonly { readonly name: string }[];
    readonly matchers: Readonly<Record<string, unknown>>;
    readonly facets: Readonly<Record<string, unknown>>;
    readonly assertionMode: "hard" | "soft";
  };
}

export interface TreeStepRegistration {
  readonly kind: "step";
  readonly node: string;
  readonly keyword: "Given" | "When" | "Then";
  readonly expression: string;
  readonly options: { readonly timeout?: number | undefined; readonly tags?: string | undefined };
  readonly handler: (...args: never[]) => unknown;
  readonly source: TreeSourceRef | undefined;
}

export interface TreeHookRegistration {
  readonly kind: "hook";
  readonly node: string;
  readonly hook: string;
  readonly options: { readonly tags?: string | undefined; readonly order?: number | undefined };
  readonly handler: (...args: never[]) => unknown;
  readonly source: TreeSourceRef | undefined;
}

export interface TreeRegistry {
  readonly nodes: ReadonlyMap<string, TreeNodeMeta>;
  readonly registrations: readonly (TreeStepRegistration | TreeHookRegistration)[];
}
