// @ts-check
//
// Where every address the site has ever served now lives. The docs plugin cannot know the old
// addresses, so they are listed here, and the redirects plugin writes a page at each one.
//
// Two lists use this file: `docusaurus.config.js` (the redirects plugin) and
// `scripts/doc-addresses.spec.ts` (every address a package prints must be a page or a redirect).
// Keep it a plain CommonJS module with no imports so both can read it.

/** Where the pages were before the move into Guide, How-to, Reference and Concepts, and where later splits sent them: [old, new], both under /docs. */
const pageMoves = [
  ["/intro",                                       "/guide/what-autometa-is"],
  ["/getting-started/intro",                       "/guide/quick-start"],
  ["/getting-started/installation",                "/guide/quick-start"],
  ["/getting-started/from-scratch",                "/guide/install-and-run"],
  ["/getting-started/authoring",                   "/guide/authoring"],
  ["/getting-started/suite-tree",                  "/guide/suite-tree"],
  ["/getting-started/monorepos",                   "/how-to/project/monorepos"],
  ["/getting-started/best-practices",              "/how-to/project/best-practices"],
  ["/getting-started/cucumber-expressions",        "/how-to/steps-and-data/cucumber-expressions"],
  ["/getting-started/assertion-plugins",           "/how-to/assertions/assertion-plugins"],
  ["/getting-started/http-steps",                  "/how-to/http-and-apis/mapped-http-steps"],
  ["/getting-started/openapi",                     "/how-to/http-and-apis/openapi"],
  ["/reference/openapi-coverage",                  "/how-to/http-and-apis/openapi-coverage"],
  ["/how-to/http-and-apis/http-steps",             "/how-to/http-and-apis/mapped-http-steps"],
  ["/getting-started/runners",                     "/how-to/running/runners"],
  ["/getting-started/services-for-a-run",          "/how-to/running/services-for-a-run"],
  ["/getting-started/flaky-scenarios",             "/how-to/running/flaky-scenarios"],
  ["/getting-started/repeat-runs",                 "/how-to/running/repeat-runs"],
  ["/getting-started/verify-your-project",         "/how-to/checking/verify-your-project"],
  ["/getting-started/check-your-steps",            "/how-to/checking/check-your-steps"],
  ["/getting-started/preflight",                   "/how-to/checking/preflight"],
  ["/reference/testrail-cucumber",                 "/how-to/integrations/testrail-cucumber"],
  ["/getting-started/migration-v1",                "/migrating/from-autometa-v0"],
  ["/architecture/runtime",                        "/concepts/how-a-run-works"],
  ["/architecture/hooks-lifecycle",                "/concepts/lifecycle-and-scopes"],
  ["/architecture/how-autometa-decides-what-runs", "/concepts/how-autometa-decides-what-runs"],
  ["/architecture/discovery",                      "/concepts/how-autometa-decides-what-runs"],
  ["/architecture/running-without-the-cli",        "/concepts/for-tool-authors/running-without-the-cli"],
  ["/reference/project-api",                       "/concepts/for-tool-authors/project-api"],
  ["/architecture/shared-state",                   "/concepts/for-tool-authors/shared-state"],
  ["/reference/api",                               "/reference/api/packages-and-imports"],
  ["/reference/suite-tree-api",                    "/reference/api/suite-tree-api"],
  ["/reference/assertions",                        "/reference/api/assertions"],
  ["/reference/data-tables",                       "/reference/api/data-tables"],
  ["/reference/step-runtime",                      "/reference/api/step-runtime"],
  ["/reference/http-client",                       "/reference/api/http-client"],
  ["/reference/dto-builder",                       "/reference/api/dto-builder"],
  ["/reference/openapi",                           "/reference/api/openapi"],
  ["/reference/cli",                               "/reference/technical/cli"],
  ["/reference/configuration",                     "/reference/technical/configuration"],
  ["/reference/error-codes",                       "/reference/error-codes"],
  ["/reference/messages",                          "/reference/technical/messages"],
  ["/reference/events",                            "/reference/technical/events"],
  ["/reference/report",                            "/reference/technical/report"],
  ["/reference/statuses",                          "/reference/technical/statuses"],
  ["/reference/terminal-output",                   "/reference/technical/terminal-output"],
  ["/reference/quarantine",                        "/reference/technical/quarantine"],
];

/**
 * The docs were once served under a version segment, `/docs/v<core version>/...`, one per release
 * candidate of `@autometa/core` and then `@autometa/autometa`. Packages printed those addresses.
 */
const versionSegments = ["v1.0.0-rc1", "v1.0.0-rc.1", "v1.0.0-rc.2", "v1.0.0-rc.3", "v1.0.0-rc.4", "v1.0.0-rc.5", "v1.0.0-rc.6"];

/** The v0 pages that were served under `/docs/legacy/`. They are not on this site; the v0 page says where they are. */
const legacyPages = [
  "/cucumber/cucumber_markdown/intro",
  "/cucumber/intro",
  "/cucumber/test_runner/api-testing/builders",
  "/cucumber/test_runner/api-testing/configuring-jest",
  "/cucumber/test_runner/api-testing/cucumber-expressions",
  "/cucumber/test_runner/api-testing/http-clients",
  "/cucumber/test_runner/api-testing/phrases",
  "/cucumber/test_runner/api-testing/schemas-and-interfaces",
  "/cucumber/test_runner/api-testing/setting-up",
  "/cucumber/test_runner/api-testing/static-data",
  "/cucumber/test_runner/api-testing/writing-gherkin-get-product",
  "/cucumber/test_runner/api-testing/writing-step-definitions",
  "/cucumber/test_runner/cucumber_expressions",
  "/cucumber/test_runner/datatables",
  "/cucumber/test_runner/datetime",
  "/cucumber/test_runner/dependency_injection",
  "/cucumber/test_runner/file-proxies",
  "/cucumber/test_runner/getting_started",
  "/cucumber/test_runner/hooks",
  "/cucumber/test_runner/http-client",
  "/cucumber/test_runner/intro",
  "/cucumber/test_runner/magic-tags",
  "/cucumber/test_runner/phrases",
  "/cucumber/test_runner/step-arguments",
  "/cucumber/test_runner/step_definitions",
  "/intro",
  "/libraries/dto-builder/intro",
  "/libraries/intro",
  "/libraries/overloaded/intro",
  "/playwright/intro",
  "/playwright/page-components/fixtures",
  "/playwright/page-components/intro",
  "/selenium/intro",
];

/** The page the current docs start on. */
const landing = "/guide/what-autometa-is";

/** The one page a v0 address lands on. */
const v0Page = "/migrating/autometa-v0";

/** @returns {{ from: string[]; to: string }[]} in the shape of the redirects plugin's `redirects` option (paths under /docs). */
function docsRedirects() {
  /** @type {Map<string, string[]>} */
  const byTarget = new Map();
  const add = (from, to) => {
    if (from === to) return;
    byTarget.set(to, [...(byTarget.get(to) ?? []), from]);
  };

  for (const [oldPath, newPath] of pageMoves) {
    add(oldPath, newPath);
    for (const version of versionSegments) add(`/${version}${oldPath}`, newPath);
  }
  add("/reference/technical/error-codes", "/reference/error-codes");
  add("/concepts/discovery", "/concepts/how-autometa-decides-what-runs");
  add("/how-to/running/keep-report-history-on-github-pages", "/how-to/ci-and-reporting/keep-report-history-on-github-pages");
  add("/how-to/http-and-apis/coming-from-karate", "/migrating/coming-from-karate");
  // The two guide pages the chapters of the café replaced.
  add("/guide/getting-started", "/guide/quick-start");
  add("/guide/from-scratch", "/guide/install-and-run");
  // The installation page: the quick start installs, and the host pages set up each runner.
  add("/guide/installation", "/guide/quick-start");
  for (const version of versionSegments) {
    add(`/${version}`, landing);
  }
  add("/legacy", v0Page);
  for (const page of legacyPages) add(`/legacy${page}`, v0Page);

  return [...byTarget].map(([to, from]) => ({ to: "/docs" + to, from: from.map((path) => "/docs" + path) }));
}

module.exports = { pageMoves, versionSegments, legacyPages, landing, v0Page, docsRedirects };
