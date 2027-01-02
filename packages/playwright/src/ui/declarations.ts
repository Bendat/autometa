import { AM3701, AM3702, UIError } from "./errors";
import { isSpec, type LocatorSpec } from "./locators";

declare const DECL: unique symbol;
declare const SHAPE: unique symbol;

export type ElementKind = "button" | "input" | "text" | "checkbox" | "select" | "link" | "element";
export type DeclKind = ElementKind | "component" | "page" | "list";

/**
 * What every declaration carries: its kind and its path ("menu › basket › count"), for reports; and, for the types
 * only, the shape it resolves to (children, page path).
 */
export interface DeclBase<Kind extends DeclKind, C = {}, Path extends string = string> {
  readonly [DECL]: { readonly kind: Kind; readonly path: string };
  readonly [SHAPE]?: { readonly children: C; readonly path: Path };
}
/** A declaration of any kind. */
export type AnyDecl = DeclBase<DeclKind, any, any>;
/** What a component can hold: elements, components, lists (a page is never a child). */
export type ChildDecl = DeclBase<Exclude<DeclKind, "page">, any, any>;

/** A child element, as a component declares it: a kind and a locator. */
export interface ElementDecl<K extends ElementKind = ElementKind> extends DeclBase<K> {
  readonly kind: K;
}

/** What a component or page declares: named children. */
export type Children = { readonly [name: string]: ChildDecl };
/** Names a declaration, or what it binds to, keeps for itself: a child cannot take them. */
export type Reserved = "within" | "kind" | "path" | "named" | "at" | "locator";
/** A bound page also has its Playwright `page`. */
export type PageReserved = Reserved | "page";
export type NoReserved<C, Names extends string = Reserved> = {
  readonly [K in keyof C]: K extends Names ? `"${K & string}" is a name a declaration keeps for itself: rename the child` : C[K];
};

/**
 * A component: a declared shape, and only shape. Its children are on it as declarations, so `MenuPage.basket.count`
 * names a path without anything else being written.
 */
export type ComponentDecl<C> = DeclBase<"component", C> & { readonly [K in keyof C]: C[K] } & {
  /** Where the component's own element is, inside whatever holds it. Without it, the component is its parent's element. */
  within(at: LocatorSpec): ComponentDecl<C>;
};

/** A page: a component with a path, resolved against the browser's base URL. `:name` segments are parameters. */
export type PageDecl<C, Path extends string = string> = DeclBase<"page", C, Path> & { readonly [K in keyof C]: C[K] } & {
  readonly path: Path;
};

export interface PageOptions {
  /** The page's own element: its children are found inside it. Default: `body`. */
  readonly root?: LocatorSpec;
  /** The page's title, kept on the declaration for the page check. Default: none. */
  readonly title?: string | RegExp;
  /** The roles that can open the page, kept on the declaration. Nothing reads them yet. Default: every role. */
  readonly roles?: readonly string[];
}

/** A list of components: `list(MenuItem, by.role("listitem"))`. Plural things are lists; a child is one element. */
export type ListDecl<C> = DeclBase<"list", C> & {
  /** The item whose text or accessible name matches: `MenuPage.items.named("flat white").add`. */
  named(name: string | RegExp): ComponentDecl<C>;
  /** The item at an index, from 0. */
  at(index: number): ComponentDecl<C>;
};

/** The parameters a page path names: `"/orders/:id"` → `{ id: string }`. */
export type PathParams<P extends string> = P extends `${string}:${infer Name}/${infer Rest}`
  ? { readonly [K in Name]: string } & PathParams<`/${Rest}`>
  : P extends `${string}:${infer Name}`
    ? { readonly [K in Name]: string }
    : {};

// ------------------------------------------------------------------------------------------------ what a declaration holds

/** One narrowing on the way from the root to an element. */
export type Step =
  | { readonly by: "spec"; readonly spec: LocatorSpec }
  | { readonly by: "name"; readonly name: string | RegExp; readonly items: LocatorSpec }
  | { readonly by: "index"; readonly index: number };

/** What was declared, without where it is used. */
export interface Template {
  readonly kind: DeclKind;
  /** The own element, inside the parent's. Without it, it is the parent's element. */
  readonly at?: LocatorSpec | undefined;
  readonly children?: ReadonlyArray<readonly [string, DeclData]> | undefined;
  readonly item?: DeclData | undefined;
  readonly page?: (PageOptions & { readonly url: string }) | undefined;
}

/** A declaration where it is used: its path for reports, and the steps to the element that holds it. */
export interface DeclData {
  readonly kind: DeclKind;
  readonly path: string;
  readonly steps: readonly Step[];
  readonly template: Template;
}

// `Symbol.for`, so that a declaration made by one copy of this package binds in another (ESM and CommonJS).
const DATA = Symbol.for("@autometa/playwright/declaration");

export const readDecl = (value: unknown): DeclData | undefined =>
  typeof value === "object" && value !== null ? (value as { readonly [DATA]?: DeclData })[DATA] : undefined;

/** The steps from the root to a declaration's own element. */
export const stepsTo = ({ steps, template }: DeclData): readonly Step[] =>
  template.at ? [...steps, { by: "spec", spec: template.at }] : steps;

const RESERVED: ReadonlySet<string> = new Set<Reserved>(["within", "kind", "path", "named", "at", "locator"]);
const PAGE_RESERVED: ReadonlySet<string> = new Set<PageReserved>([...(RESERVED as ReadonlySet<Reserved>), "page"]);

/** A template used at a path, below the steps of what holds it. Its children and items are placed below it in turn. */
export function place(template: Template, path: string, steps: readonly Step[]): DeclData {
  return { kind: template.kind, path, steps, template };
}

/** The data of a child of `parent`, under its key. The child keeps the steps it already had (`Other.form.email`). */
export function childOf(parent: DeclData, key: string, child: DeclData): DeclData {
  return place(child.template, `${parent.path} › ${key}`, [...stepsTo(parent), ...child.steps]);
}

const label = (name: string | RegExp): string => (typeof name === "string" ? `'${name}'` : String(name));

/** One item of a list: the list's matches, narrowed to one, then the item's own `within`. */
export function itemOf(list: DeclData, pick: string | RegExp | number): DeclData {
  const item = list.template.item as DeclData;
  const items = list.template.at as LocatorSpec;
  const step: Step = typeof pick === "number" ? { by: "index", index: pick } : { by: "name", name: pick, items };
  const picked = typeof pick === "number" ? `#${pick}` : label(pick);
  return place(item.template, `${list.path} › ${picked}`, [...stepsTo(list), step, ...item.steps]);
}

// ------------------------------------------------------------------------------------------------ the public values

/** The value a user holds for a declaration's data. */
export function declaration(data: DeclData): object {
  const own: Record<string | symbol, unknown> = { [DATA]: data };
  for (const [key, child] of data.template.children ?? []) {
    Object.defineProperty(own, key, { enumerable: true, get: () => declaration(childOf(data, key, child)) });
  }
  switch (data.kind) {
    case "component":
      own["within"] = (at: LocatorSpec) => declaration(place({ ...data.template, at }, data.path, data.steps));
      break;
    case "page":
      own["path"] = data.template.page?.url;
      break;
    case "list":
      own["named"] = (name: string | RegExp) => declaration(itemOf(data, name));
      own["at"] = (index: number) => declaration(itemOf(data, index));
      break;
    default:
      own["kind"] = data.kind;
  }
  return Object.freeze(own);
}

const what = (value: unknown): string => {
  if (readDecl(value)) return `a ${readDecl(value)?.kind}`;
  if (isSpec(value)) return "a locator without a kind, such as button(...)";
  return value === null ? "null" : typeof value;
};

function childrenOf(
  owner: string,
  children: object,
  reserved: ReadonlySet<string> = RESERVED
): ReadonlyArray<readonly [string, DeclData]> {
  return Object.entries(children).map(([key, child]) => {
    if (reserved.has(key)) {
      throw new UIError(AM3701, `"${key}" in "${owner}" is a name a declaration keeps for itself. Rename the child.`);
    }
    const data = readDecl(child);
    if (!data || data.kind === "page") {
      throw new UIError(AM3702, `"${key}" in "${owner}" is ${what(child)}, not an element, a component or a list.`);
    }
    return [key, data] as const;
  });
}

const elementOf =
  <K extends ElementKind>(kind: K) =>
  (at: LocatorSpec): ElementDecl<K> =>
    declaration(place({ kind, at }, at.describe, [])) as ElementDecl<K>;

/** A button: `click`, `text`. */
export const button = elementOf("button");
/** A text field: `fill`, `clear`, `value`. */
export const input = elementOf("input");
/** Something a user reads: `text`. */
export const text = elementOf("text");
/** A checkbox or radio button: `check`, `uncheck`, `isChecked`. */
export const checkbox = elementOf("checkbox");
/** A `select`: `selectOption`, `value`. */
export const select = elementOf("select");
/** A link: `click`, `text`, `href`. */
export const link = elementOf("link");
/** Anything else: only `.locator`. */
export const element = elementOf("element");

/** A named part of a page, with its children. */
export function component<const C extends Children>(name: string, children: C & NoReserved<C>): ComponentDecl<C> {
  const template: Template = { kind: "component", children: childrenOf(name, children) };
  return declaration(place(template, name, [])) as ComponentDecl<C>;
}

/** A named component with a path. */
export function page<const Path extends string, const C extends Children>(
  name: string,
  path: Path,
  children: C & NoReserved<C, PageReserved>,
  options: PageOptions = {}
): PageDecl<C, Path> {
  const template: Template = {
    kind: "page",
    at: options.root,
    children: childrenOf(name, children, PAGE_RESERVED),
    page: { ...options, url: path },
  };
  return declaration(place(template, name, [])) as PageDecl<C, Path>;
}

/** Several of a component: `at` matches every item, inside what holds the list. */
export function list<C>(item: ComponentDecl<C>, at: LocatorSpec): ListDecl<C> {
  const data = readDecl(item);
  if (data?.kind !== "component") {
    throw new UIError(AM3702, `The item of a list is ${what(item)}, not a component.`);
  }
  return declaration(place({ kind: "list", at, item: data }, data.path, [])) as ListDecl<C>;
}
