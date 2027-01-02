import type { Locator, Page } from "@playwright/test";

const write = (value: unknown): string => {
  if (typeof value === "string") return `'${value}'`;
  if (value instanceof RegExp || typeof value !== "object" || value === null) return String(value);
  if ("chain" in value) return String((value as { chain: string }).chain);
  return `{${Object.entries(value).map(([key, entry]) => `${key}: ${write(entry)}`).join(", ")}}`;
};

const LOCATORS = ["getByRole", "getByLabel", "getByPlaceholder", "getByText", "getByTitle", "getByAltText", "getByTestId", "locator", "filter", "nth", "and", "or"];

/** A stand-in for Playwright's `Page` that records the calls that made each locator, and what was done with it. */
export function fakePage(answers: Readonly<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const node = (chain: string, isPage: boolean): Record<string, unknown> => {
    const self: Record<string, unknown> = { chain };
    for (const method of LOCATORS) {
      self[method] = (...args: unknown[]) => {
        const call = `${method}(${args.map(write).join(", ")})`;
        return node(chain === "" ? call : `${chain}.${call}`, false);
      };
    }
    for (const method of ["click", "fill", "clear", "check", "uncheck", "selectOption", "innerText", "inputValue", "getAttribute", "isChecked", "count"]) {
      self[method] = async (...args: unknown[]) => {
        calls.push(`${chain} ${method}(${args.filter((arg) => arg !== undefined).map(write).join(", ")})`);
        return answers[method];
      };
    }
    if (isPage) self["goto"] = () => undefined;
    else self["page"] = () => page;
    return self;
  };
  const page = node("", true) as unknown as Page;
  /** A locator of a child frame, as Playwright makes one: it holds its frame, whose calls are written `frame.`. */
  const inFrame = (chain: string): Locator => {
    const frame = node("frame", true);
    const own = (locator: Record<string, unknown>): Record<string, unknown> => {
      for (const method of LOCATORS) {
        const make = locator[method] as (...args: unknown[]) => Record<string, unknown>;
        locator[method] = (...args: unknown[]) => own(make(...args));
      }
      locator["_frame"] = frame;
      return locator;
    };
    return own(node(chain, false)) as unknown as Locator;
  };
  return { page, calls, inFrame };
}

export const chainOf = (bound: { readonly locator: Locator }): string => (bound.locator as unknown as { chain: string }).chain;
