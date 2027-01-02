import type { Locator, Page } from "@playwright/test";

/** A role Playwright knows, as `page.getByRole` takes it. */
export type AriaRole = Parameters<Page["getByRole"]>[0];
/** The options of `page.getByRole`, unchanged. */
export type ByRoleOptions = NonNullable<Parameters<Page["getByRole"]>[1]>;
type TextOptions = { readonly exact?: boolean };
type FilterOptions = {
  readonly hasText?: string | RegExp;
  readonly hasNotText?: string | RegExp;
  readonly has?: LocatorSpec;
  readonly hasNot?: LocatorSpec;
  readonly visible?: boolean;
};

declare const SPEC: unique symbol;
/**
 * Where a child is, relative to its parent's element: one of Playwright's `getBy*` calls, as a value. It is resolved
 * inside the parent each time it is used.
 */
export interface LocatorSpec {
  readonly [SPEC]: true;
  /** The call as Playwright writes it: `getByRole('button', { name: 'Add' })`. */
  readonly describe: string;
  /** Playwright's `locator.filter`, with specs where Playwright takes locators. */
  filter(options: FilterOptions): LocatorSpec;
  /** Playwright's `locator.nth`. A list (`list`) is usually the better declaration. */
  nth(index: number): LocatorSpec;
}

/** Playwright's `getBy*` as one namespace. */
export interface By {
  role(role: AriaRole, options?: ByRoleOptions): LocatorSpec;
  label(text: string | RegExp, options?: TextOptions): LocatorSpec;
  placeholder(text: string | RegExp, options?: TextOptions): LocatorSpec;
  text(text: string | RegExp, options?: TextOptions): LocatorSpec;
  title(text: string | RegExp, options?: TextOptions): LocatorSpec;
  altText(text: string | RegExp, options?: TextOptions): LocatorSpec;
  /** `getByTestId`: the attribute is Playwright's `testIdAttribute` (config `use.testIdAttribute`). */
  testId(id: string | RegExp): LocatorSpec;
  /** The escape hatch: a CSS or XPath selector, as `locator(selector)` takes it. */
  css(selector: string): LocatorSpec;
}

/** Where a spec can be resolved: a browser page, or an element of one. */
export type Root = Page | Locator;

/** The browser page of a root. Only a `Locator` has `page()`. */
export const pageOf = (root: Root): Page => ("page" in root ? root.page() : root);

// `Symbol.for`, so that a spec made by one copy of this package resolves in another (ESM and CommonJS).
const RESOLVE = Symbol.for("@autometa/playwright/resolve");
type Resolve = (root: Root) => Locator;

export const isSpec = (value: unknown): value is LocatorSpec =>
  typeof value === "object" && value !== null && RESOLVE in value;

export const resolveSpec = (spec: LocatorSpec, root: Root): Locator =>
  (spec as unknown as { readonly [RESOLVE]: Resolve })[RESOLVE](root);

const quote = (value: string): string => `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

const write = (value: unknown): string => {
  if (typeof value === "string") return quote(value);
  if (isSpec(value)) return value.describe;
  if (value instanceof RegExp || typeof value !== "object" || value === null) return String(value);
  const entries = Object.entries(value).map(([key, entry]) => `${key}: ${write(entry)}`);
  return `{ ${entries.join(", ")} }`;
};

const call = (method: string, args: readonly unknown[]): string =>
  `${method}(${args.filter((arg) => arg !== undefined).map(write).join(", ")})`;

const filterOptions = (options: FilterOptions, root: Root): Parameters<Locator["filter"]>[0] => {
  const { has, hasNot, ...rest } = options;
  // Playwright reads `has` and `hasNot` inside the element it filters, from a locator made on the page.
  return {
    ...rest,
    ...(has ? { has: resolveSpec(has, pageOf(root)) } : {}),
    ...(hasNot ? { hasNot: resolveSpec(hasNot, pageOf(root)) } : {}),
  };
};

function spec(describe: string, resolve: Resolve): LocatorSpec {
  return Object.freeze({
    describe,
    filter: (options: FilterOptions) =>
      spec(`${describe}.${call("filter", [options])}`, (root) => resolve(root).filter(filterOptions(options, root))),
    nth: (index: number) => spec(`${describe}.${call("nth", [index])}`, (root) => resolve(root).nth(index)),
    [RESOLVE]: resolve,
  }) as unknown as LocatorSpec;
}

/** A `getBy*` call that takes a value and, when given, its options. */
const getBy = <V, O>(method: string, value: V, options: O | undefined): LocatorSpec =>
  spec(call(method, [value, options]), (root) => {
    const find = (root as unknown as Record<string, (...args: readonly unknown[]) => Locator>)[method] as (
      ...args: readonly unknown[]
    ) => Locator;
    return options === undefined ? find.call(root, value) : find.call(root, value, options);
  });

/**
 * Where an element is, said the way a user sees it. Each is Playwright's `getBy*` call as a value, typed from
 * Playwright's own arguments; `by.css` is the escape hatch.
 */
export const by: By = Object.freeze({
  role: (role: AriaRole, options?: ByRoleOptions) => getBy("getByRole", role, options),
  label: (text: string | RegExp, options?: TextOptions) => getBy("getByLabel", text, options),
  placeholder: (text: string | RegExp, options?: TextOptions) => getBy("getByPlaceholder", text, options),
  text: (text: string | RegExp, options?: TextOptions) => getBy("getByText", text, options),
  title: (text: string | RegExp, options?: TextOptions) => getBy("getByTitle", text, options),
  altText: (text: string | RegExp, options?: TextOptions) => getBy("getByAltText", text, options),
  testId: (id: string | RegExp) => getBy("getByTestId", id, undefined),
  css: (selector: string) => getBy("locator", selector, undefined),
});
