/**
 * `@autometa/playwright-loader/world`: the types of Playwright's `page`, `context`, `request` and `browserName` on a
 * scenario's world (D-192). Import it once, in the suite's root:
 *
 * ```ts
 * import "@autometa/playwright-loader/world";
 * ```
 *
 * It holds no code. It augments `HostWorld` of `@autometa/suite-tree` for the whole TypeScript program that includes
 * it, so a suite that also runs on another host is type-checked with a tsconfig of its own. At run time, `page` and
 * `context` are there for the scenarios of a node that declares `playwright: ["page"]`, and `context` alone for one that
 * declares `["context"]`; `request` and `browserName` for every scenario on Playwright.
 *
 * @packageDocumentation
 */
import type { APIRequestContext, BrowserContext, Page, PlaywrightWorkerOptions } from "@playwright/test";

// An augmentation alone does not bring the module it augments into a program. This does, and it is kept in the built
// declarations, so the augmentation holds even where nothing else has imported the suite tree yet.
export type { HostWorld } from "@autometa/suite-tree";

declare module "@autometa/suite-tree" {
  interface HostWorld {
    /** The test's page. The scenario's node, or a node above it, declares `playwright: ["page"]`. */
    readonly page: Page;
    /** The test's browser context. The scenario's node, or a node above it, declares `playwright: ["page"]` or `["context"]`. */
    readonly context: BrowserContext;
    /** The test's API request context, with the config's `baseURL` and headers. */
    readonly request: APIRequestContext;
    /** The browser of the Playwright project the test runs in. */
    readonly browserName: PlaywrightWorkerOptions["browserName"];
  }
}
