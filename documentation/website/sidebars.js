// @ts-check

// Every page is listed by hand. Nothing is generated from the folders, so the order is the order below
// and a new page does not appear until it is added here. A page belongs to one part (see CONTRIBUTING.md).

/** @type {import('@docusaurus/plugin-content-docs').SidebarsConfig} */
const sidebars = {
  guide: [
    "guide/what-autometa-is",
    "guide/quick-start",
    {
      type: "category",
      label: "Build a suite: the café",
      collapsed: false,
      items: [
        {
          type: "category",
          label: "Part 1: a first scenario",
          collapsed: false,
          items: [
            "guide/part-1/the-cafe",
            "guide/part-1/install-and-run",
            "guide/part-1/features-in-business-language",
            "guide/part-1/steps-and-the-world",
          ],
        },
        {
          type: "category",
          label: "Part 2: testing the API",
          collapsed: false,
          items: [
            "guide/part-2/configuration-and-environment",
            "guide/part-2/fixtures-and-scopes",
            "guide/part-2/call-the-api",
            "guide/part-2/share-values-with-state",
            "guide/part-2/assert-with-ensure",
          ],
        },
        {
          type: "category",
          label: "Part 3: a suite that grows",
          collapsed: false,
          items: [
            "guide/part-3/groups-and-modules",
            "guide/part-3/a-second-service",
            "guide/part-3/hooks-and-tags",
            "guide/part-3/http-steps-without-step-code",
            "guide/part-3/check-before-you-run",
          ],
        },
        {
          type: "category",
          label: "Part 4: running it for real",
          collapsed: false,
          items: [
            "guide/part-4/retries-repeats-and-quarantine",
            "guide/part-4/choose-a-host",
            "guide/part-4/run-in-ci",
            "guide/part-4/read-the-report",
            "guide/part-4/where-next",
          ],
        },
      ],
    },
    {
      // Long pages that hold more than the chapters cover. Each is split into the how-to and reference pages it belongs to.
      type: "category",
      label: "Earlier guide pages",
      collapsed: true,
      items: ["guide/authoring", "guide/suite-tree"],
    },
  ],

  howTo: [
    {
      type: "category",
      label: "Project",
      items: ["how-to/project/monorepos", "how-to/project/best-practices", "how-to/project/read-a-project-file"],
    },
    {
      type: "category",
      label: "Steps and data",
      items: [
        "how-to/steps-and-data/cucumber-expressions",
        "how-to/steps-and-data/standard-decorators",
        "how-to/steps-and-data/unique-test-data",
        "how-to/steps-and-data/compose-fixtures-from-classes",
      ],
    },
    {
      type: "category",
      label: "Assertions",
      items: [
        "how-to/assertions/assertion-plugins",
        "how-to/assertions/domain-matchers",
        "how-to/assertions/see-what-a-step-asserted",
      ],
    },
    {
      type: "category",
      label: "HTTP and APIs",
      items: [
        "how-to/http-and-apis/technical-http-steps",
        "how-to/http-and-apis/mapped-http-steps",
        "how-to/http-and-apis/mask-secrets",
        "how-to/http-and-apis/test-an-event-consumer",
        "how-to/http-and-apis/openapi",
        "how-to/http-and-apis/openapi-coverage",
        "how-to/http-and-apis/calls-outside-your-api",
      ],
    },
    {
      type: "category",
      label: "Pages and UI",
      items: ["how-to/ui/describe-pages-with-components", "how-to/ui/write-scenarios-with-several-users"],
    },
    {
      type: "category",
      label: "Running",
      items: [
        {
          type: "category",
          label: "Hosts",
          items: [
            "how-to/running/runners",
            "how-to/running/standalone",
            "how-to/running/vitest",
            "how-to/running/jest",
            "how-to/running/playwright",
            "how-to/running/playwright-browser",
            "how-to/running/playwright-reports",
          ],
        },
        "how-to/running/select-what-runs",
        "how-to/running/test-kinds",
        "how-to/running/tag-filters",
        "how-to/running/services-for-a-run",
        "how-to/running/flaky-scenarios",
        "how-to/running/repeat-runs",
        "how-to/running/quarantine-a-scenario",
        "how-to/running/rerun-on-save",
        "how-to/running/parallel-feature-files",
        "how-to/running/share-set-up-data",
        "how-to/running/run-a-load-test",
        "how-to/running/scale-a-load-test",
        "how-to/running/measure-processing-lag",
      ],
    },
    {
      type: "category",
      label: "Checking",
      items: [
        "how-to/checking/which-check-to-run",
        "how-to/checking/verify-your-project",
        "how-to/checking/check-your-steps",
        "how-to/checking/check-the-environment",
        "how-to/checking/preflight",
      ],
    },
    {
      type: "category",
      label: "CI and reporting",
      items: [
        "how-to/ci-and-reporting/github-actions",
        "how-to/ci-and-reporting/fold-passed-scenarios",
        "how-to/ci-and-reporting/build-a-report",
        "how-to/ci-and-reporting/keep-report-history-on-github-pages",
        "how-to/ci-and-reporting/messages-stream",
        "how-to/ci-and-reporting/listen-to-events",
      ],
    },
    {
      type: "category",
      label: "Integrations",
      items: ["how-to/integrations/testrail-cucumber"],
    },
    {
      type: "category",
      label: "Migrating",
      items: [
        "migrating/from-autometa-v0",
        "migrating/v0-parameter-types",
        "migrating/v0-event-subscribers",
        "migrating/autometa-v0",
        "migrating/coming-from-cucumber-js",
        "migrating/coming-from-cucumber-jvm",
        "migrating/coming-from-karate",
      ],
    },
  ],

  reference: [
    {
      type: "category",
      label: "API",
      collapsed: false,
      items: [
        "reference/api/packages-and-imports",
        "reference/api/suite-tree-api",
        "reference/api/assertions",
        "reference/api/data-tables",
        "reference/api/step-runtime",
        "reference/api/injection",
        "reference/api/http-client",
        "reference/api/http-steps",
        "reference/api/http-envelopes",
        "reference/api/dto-builder",
        "reference/api/openapi",
        "reference/api/playwright-ui",
      ],
    },
    {
      type: "category",
      label: "Technical",
      collapsed: false,
      items: [
        "reference/technical/cli",
        "reference/technical/configuration",
        "reference/technical/error-codes",
        "reference/technical/messages",
        "reference/technical/events",
        "reference/technical/statuses",
        "reference/technical/terminal-output",
        "reference/technical/quarantine",
        "reference/technical/report",
        "reference/technical/sample-reports",
      ],
    },
  ],

  concepts: [
    "concepts/how-a-run-works",
    "concepts/suite-tree-and-scoping",
    "concepts/how-autometa-decides-what-runs",
    "concepts/lifecycle-and-scopes",
    "concepts/hosts",
    "concepts/one-suite-two-modes",
    "concepts/how-ensure-works",
    "concepts/diagnostics-and-failures",
    {
      type: "category",
      label: "For tool authors",
      items: [
        "concepts/for-tool-authors/running-without-the-cli",
        "concepts/for-tool-authors/project-api",
        "concepts/for-tool-authors/shared-state",
      ],
    },
  ],
};

module.exports = sidebars;
