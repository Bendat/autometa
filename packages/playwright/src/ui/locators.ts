import type { Frame, Locator, Page } from "@playwright/test";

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

/** Where a spec can be resolved: a browser page, one of its frames, or an element. */
export type Root = Page | Frame | Locator;

/**
 * The page or frame a root is in. Playwright takes a locator into `has`, `hasNot`, `and` and `or` only when it was made
 * in the same frame, and one made from the outer locator itself would be looked for inside each match, so it has to be
 * made on the frame. A `Locator` has no public way to its frame: Playwright keeps it in `_frame`. Only a page and a
 * frame have `goto`. The browser test filters inside a child frame, so a Playwright that moved the field fails it.
 */
export const scopeOf = (root: Root): Page | Frame =>
  "goto" in root ? root : ((root as { readonly _frame?: Frame })._frame ?? root.page());

// `Symbol.for`, so that a spec made by one copy of this package resolves in another (ESM and CommonJS).
const RESOLVE = Symbol.for("@autometa/playwright/resolve");
type Resolve = (root: Root) => Locator;
// What `by.role` was asked, kept through `filter` and `nth`, so that a list can ask each item's accessible name.
const ROLE = Symbol.for("@autometa/playwright/role");
type Role = { readonly role: AriaRole; readonly options: ByRoleOptions | undefined };

export const isSpec = (value: unknown): value is LocatorSpec =>
  typeof value === "object" && value !== null && RESOLVE in value;

export const resolveSpec = (spec: LocatorSpec, root: Root): Locator =>
  (spec as unknown as { readonly [RESOLVE]: Resolve })[RESOLVE](root);

/**
 * The items among `found` (the matches of `spec`) that have a name. Playwright reads an accessible name only together
 * with a role, so where the items were found by role it is `getByRole(role, { name })`; otherwise only a label can be
 * asked for.
 */
export const withName = (spec: LocatorSpec, found: Locator, name: string | RegExp): Locator => {
  const role = (spec as unknown as { readonly [ROLE]?: Role })[ROLE];
  const scope = scopeOf(found);
  if (!role) return found.and(scope.getByLabel(name));
  // `exact` was said of the name `by.role` was given, not of this one.
  const { exact: _, ...options } = role.options ?? {};
  return found.and(scope.getByRole(role.role, { ...options, name }));
};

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
  // Playwright looks for `has` and `hasNot` inside each element it filters, with a locator made on the same frame.
  return {
    ...rest,
    ...(has ? { has: resolveSpec(has, scopeOf(root)) } : {}),
    ...(hasNot ? { hasNot: resolveSpec(hasNot, scopeOf(root)) } : {}),
  };
};

function spec(describe: string, resolve: Resolve, role?: Role): LocatorSpec {
  return Object.freeze({
    describe,
    filter: (options: FilterOptions) =>
      spec(`${describe}.${call("filter", [options])}`, (root) => resolve(root).filter(filterOptions(options, root)), role),
    nth: (index: number) => spec(`${describe}.${call("nth", [index])}`, (root) => resolve(root).nth(index), role),
    [RESOLVE]: resolve,
    [ROLE]: role,
  }) as unknown as LocatorSpec;
}

/** A `getBy*` call that takes a value and, when given, its options. */
const getBy = <V, O>(method: string, value: V, options: O | undefined, role?: Role): LocatorSpec =>
  spec(
    call(method, [value, options]),
    (root) => {
      const find = (root as unknown as Record<string, (...args: readonly unknown[]) => Locator>)[method] as (
        ...args: readonly unknown[]
      ) => Locator;
      return options === undefined ? find.call(root, value) : find.call(root, value, options);
    },
    role
  );

/**
 * Where an element is, said the way a user sees it. Each is Playwright's `getBy*` call as a value, typed from
 * Playwright's own arguments; `by.css` is the escape hatch.
 */
export const by: By = Object.freeze({
  role: (role: AriaRole, options?: ByRoleOptions) => getBy("getByRole", role, options, { role, options }),
  label: (text: string | RegExp, options?: TextOptions) => getBy("getByLabel", text, options),
  placeholder: (text: string | RegExp, options?: TextOptions) => getBy("getByPlaceholder", text, options),
  text: (text: string | RegExp, options?: TextOptions) => getBy("getByText", text, options),
  title: (text: string | RegExp, options?: TextOptions) => getBy("getByTitle", text, options),
  altText: (text: string | RegExp, options?: TextOptions) => getBy("getByAltText", text, options),
  testId: (id: string | RegExp) => getBy("getByTestId", id, undefined),
  css: (selector: string) => getBy("locator", selector, undefined),
});
