import type { Locator, Page } from "@playwright/test";

import {
  childOf,
  itemOf,
  readDecl,
  stepsTo,
  type AnyDecl,
  type ChildDecl,
  type DeclBase,
  type DeclData,
  type ElementKind,
  type Step,
} from "./declarations";
import { AM3702, AM3703, UIError } from "./errors";
import { pageOf, resolveSpec, type Root } from "./locators";

/** What every bound thing has: Playwright's `Locator` (everything Playwright offers) and the path. */
export interface UIElement<K extends ElementKind | "component" | "page" | "list" = ElementKind> {
  readonly kind: K;
  readonly locator: Locator;
  readonly path: string;
}
type ClickOptions = Parameters<Locator["click"]>[0];
type FillOptions = Parameters<Locator["fill"]>[1];

export interface Button extends UIElement<"button"> {
  click(options?: ClickOptions): Promise<void>;
  /** Its text now (`innerText`, trimmed). */
  text(): Promise<string>;
}
export interface Link extends UIElement<"link"> {
  click(options?: ClickOptions): Promise<void>;
  /** Its text now (`innerText`, trimmed). */
  text(): Promise<string>;
  href(): Promise<string | null>;
}
export interface Input extends UIElement<"input"> {
  fill(value: string, options?: FillOptions): Promise<void>;
  clear(): Promise<void>;
  /** Its value now (`inputValue`). */
  value(): Promise<string>;
}
export interface Text extends UIElement<"text"> {
  /** Its text now (`innerText`, trimmed). */
  text(): Promise<string>;
}
export interface Checkbox extends UIElement<"checkbox"> {
  check(): Promise<void>;
  uncheck(): Promise<void>;
  isChecked(): Promise<boolean>;
}
export interface Select extends UIElement<"select"> {
  selectOption(value: string | readonly string[]): Promise<void>;
  /** Its value now (`inputValue`). */
  value(): Promise<string>;
}
// eslint-disable-next-line @typescript-eslint/no-empty-interface -- a kind of its own, with no methods
export interface Element extends UIElement<"element"> {}

export type ElementOf<K extends ElementKind> = {
  button: Button;
  input: Input;
  text: Text;
  checkbox: Checkbox;
  select: Select;
  link: Link;
  element: Element;
}[K];

export type BoundComponent<C> = UIElement<"component"> & { readonly [K in keyof C]: Bound<C[K]> };
export type BoundPage<C> = UIElement<"page"> & { readonly [K in keyof C]: Bound<C[K]> } & {
  /** The Playwright page this resolved to. */
  readonly page: Page;
};
export interface BoundList<C> extends UIElement<"list"> {
  /** The item whose text or accessible name matches. */
  named(name: string | RegExp): BoundComponent<C>;
  /** The item at an index, from 0. */
  at(index: number): BoundComponent<C>;
  /** How many items there are now. */
  count(): Promise<number>;
  /** The items there are now, by index. */
  all(): Promise<readonly BoundComponent<C>[]>;
  [Symbol.asyncIterator](): AsyncIterator<BoundComponent<C>>;
}

/** A declaration, resolved in a browser. */
export type Bound<D> = D extends DeclBase<infer K, infer C, any>
  ? K extends ElementKind
    ? ElementOf<K>
    : K extends "list"
      ? BoundList<C>
      : K extends "page"
        ? BoundPage<C>
        : BoundComponent<C>
  : never;

/** Anything a locator stands behind. */
export type Located = UIElement<ElementKind | "component" | "page" | "list">;

const narrow = (current: Root, step: Step): Locator => {
  if (step.by === "spec") return resolveSpec(step.spec, current);
  // A list's matches: only a `spec` step comes before a `name` or an `index`, so `current` is a Locator.
  const items = current as Locator;
  if (step.by === "index") return items.nth(step.index);
  // Text inside the item, or the item's own accessible name, which `hasText` does not read.
  return items.filter({ hasText: step.name }).or(items.and(pageOf(items).getByLabel(step.name)));
};

const locate = (root: Root, data: DeclData): Locator => {
  const found = stepsTo(data).reduce(narrow, root);
  // Nothing narrowed a browser page: the element is its body.
  return "page" in found ? found : found.locator("body");
};

const textOf = async (locator: Locator): Promise<string> => (await locator.innerText()).trim();

type Methods = (locator: () => Locator) => object;

const ELEMENTS: Readonly<Record<ElementKind, Methods>> = {
  button: (locator) => ({
    click: (options?: ClickOptions) => locator().click(options),
    text: () => textOf(locator()),
  }),
  link: (locator) => ({
    click: (options?: ClickOptions) => locator().click(options),
    text: () => textOf(locator()),
    href: () => locator().getAttribute("href"),
  }),
  input: (locator) => ({
    fill: (value: string, options?: FillOptions) => locator().fill(value, options),
    clear: () => locator().clear(),
    value: () => locator().inputValue(),
  }),
  text: (locator) => ({ text: () => textOf(locator()) }),
  checkbox: (locator) => ({
    check: () => locator().check(),
    uncheck: () => locator().uncheck(),
    isChecked: () => locator().isChecked(),
  }),
  select: (locator) => ({
    selectOption: async (value: string | readonly string[]) => {
      await locator().selectOption(typeof value === "string" ? value : [...value]);
    },
    value: () => locator().inputValue(),
  }),
  element: () => ({}),
};

function listMethods(root: Root, data: DeclData, locator: () => Locator) {
  const at = (index: number) => bind(root, itemOf(data, { by: "index", index }));
  const all = async () => Array.from({ length: await locator().count() }, (_, index) => at(index));
  return {
    named: (name: string | RegExp) => bind(root, itemOf(data, { by: "name", name })),
    at,
    count: () => locator().count(),
    all,
    async *[Symbol.asyncIterator]() {
      yield* await all();
    },
  };
}

/** The bound value of a declaration. Nothing is looked up until it is used, and nothing is kept. */
function bind(root: Root, data: DeclData): object {
  const locator = () => locate(root, data);
  const bound: object = {
    kind: data.kind,
    path: data.path,
    ...(data.kind === "list"
      ? listMethods(root, data, locator)
      : data.kind === "component" || data.kind === "page"
        ? {}
        : ELEMENTS[data.kind](locator)),
    ...(data.kind === "page" ? { page: pageOf(root) } : {}),
  };
  Object.defineProperty(bound, "locator", { enumerable: true, get: locator });
  for (const [key, child] of data.template.children ?? []) {
    // A bound element's own members come first: a child cannot replace `locator` or `page`.
    if (Object.prototype.hasOwnProperty.call(bound, key)) continue;
    Object.defineProperty(bound, key, { enumerable: true, get: () => bind(root, childOf(data, key, child)) });
  }
  return Object.freeze(bound);
}

/**
 * Resolves a declaration in a Playwright page, such as the world's `page`, or inside a `Locator`. A page declaration
 * resolves in the browser page as it is, whatever its address.
 *
 * @example
 * const menu = on(page, MenuPage);
 * await menu.items.named("flat white").add.click();
 */
export function on<D extends AnyDecl>(page: Page, declaration: D): Bound<D>;
export function on<D extends ChildDecl>(parent: Locator, declaration: D): Bound<D>;
export function on(root: Root, declaration: AnyDecl): unknown {
  const data = readDecl(declaration);
  if (!data) {
    throw new UIError(AM3702, "on(...) was given something that is not a component, a page, a list or an element.");
  }
  if (data.kind === "page" && "page" in root) {
    throw new UIError(AM3703, `"${data.path}" is a page: bind it to a browser page, not inside a Locator.`);
  }
  return bind(root, data);
}
