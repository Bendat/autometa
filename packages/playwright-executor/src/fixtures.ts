// Which of Playwright's fixtures a scenario's test asks for (D-192). Playwright reads the names a test function
// destructures, before it runs the body, and sets exactly those up, so each set needs a function of its own, written
// out. `request` and `browserName` launch no browser and are always asked for; `page` and `context` launch one, and
// are asked for only where a node of the scenario declared them.
import type { APIRequestContext, BrowserContext, Page } from "@playwright/test";

import { runWithHostFixtures } from "@autometa/executor/internal";

/** What a node can declare with `playwright: [...]`. */
export type DeclaredFixture = "page" | "context";

interface Always {
  readonly request: APIRequestContext;
  readonly browserName: string;
}
interface WithPage {
  readonly page: Page;
}
interface WithContext {
  readonly context: BrowserContext;
}

/**
 * The test function to give Playwright for one scenario: it destructures what `declared` names, plus `request` and
 * `browserName`, and runs `body` with them, where the suite tree's world finds them.
 */
export const scenarioTest = (declared: readonly DeclaredFixture[], body: () => Promise<void>) => {
  const page = declared.includes("page");
  const context = declared.includes("context");
  if (page && context) {
    return async ({ page, context, request, browserName }: WithPage & WithContext & Always): Promise<void> =>
      runWithHostFixtures({ page, context, request, browserName }, body);
  }
  if (page) {
    return async ({ page, request, browserName }: WithPage & Always): Promise<void> =>
      runWithHostFixtures({ page, request, browserName }, body);
  }
  if (context) {
    return async ({ context, request, browserName }: WithContext & Always): Promise<void> =>
      runWithHostFixtures({ context, request, browserName }, body);
  }
  return async ({ request, browserName }: Always): Promise<void> => runWithHostFixtures({ request, browserName }, body);
};
