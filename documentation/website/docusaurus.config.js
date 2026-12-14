// @ts-check

const lightCode = require("./src/components/prism/light");
const darkCode = require("./src/components/prism/dark");
// The version shown in the navbar is the one `@autometa/autometa` has now.
const { version } = require("../../packages/autometa/package.json");

const baseUrl = "/autometa/";

const { docsRedirects } = require("./redirects");

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: "Autometa",
  tagline: "Write Gherkin features and run them with Autometa's own runner: one tool, Gherkin-native output.",
  favicon: "img/favicon.svg",
  // The PNG and ICO fallbacks, and the touch icon, from the brand's exports (06-brand/logo).
  headTags: [
    { tagName: "link", attributes: { rel: "icon", href: `${baseUrl}img/favicon.ico`, sizes: "any" } },
    { tagName: "link", attributes: { rel: "icon", type: "image/png", sizes: "32x32", href: `${baseUrl}img/favicon-32.png` } },
    { tagName: "link", attributes: { rel: "icon", type: "image/png", sizes: "16x16", href: `${baseUrl}img/favicon-16.png` } },
    { tagName: "link", attributes: { rel: "apple-touch-icon", href: `${baseUrl}img/apple-touch-icon.png` } },
  ],

  // The address every diagnostic prints starts here (`packages/errors/src/diagnostic-error.ts`), so
  // the url and the base path are frozen into each release: do not change them without a redirect plan.
  url: "https://bendat.github.io",
  baseUrl,

  organizationName: "bendat",
  projectName: "autometa",

  // A broken link or anchor fails the build, and the build runs on every pull request (ci.yaml).
  onBrokenLinks: "throw",
  onBrokenAnchors: "throw",

  i18n: {
    defaultLocale: "en",
    locales: ["en"],
  },

  presets: [
    [
      "classic",
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          sidebarPath: require.resolve("./sidebars.js"),
          editUrl: "https://github.com/Bendat/autometa/tree/main/documentation/website",
          // The current docs are served at /autometa/docs/ with no version in the path, so the
          // addresses packages print do not change with a release. A version is cut only when a
          // 2.0 line exists.
        },
        // The changelog and the GitHub releases are the release notes.
        blog: false,
        theme: {
          customCss: require.resolve("./src/css/custom.css"),
        },
      }),
    ],
  ],

  plugins: [
    [
      // Every address the site has served (the pages before the move, the `/docs/v<version>/...` paths,
      // the v0 pages) lands on the page that replaced it. The list is in `redirects.js`.
      "@docusaurus/plugin-client-redirects",
      /** @type {import("@docusaurus/plugin-client-redirects").Options} */
      ({ redirects: docsRedirects() }),
    ],
  ],

  themes: [
    "@docusaurus/theme-mermaid",
    [
      // Search runs in the browser from an index built with the site: no external service, and it
      // works on GitHub Pages. The index exists only in a production build (`pnpm build:docs`).
      "@easyops-cn/docusaurus-search-local",
      /** @type {import("@easyops-cn/docusaurus-search-local").PluginOptions} */
      ({
        hashed: true,
        language: ["en"],
        indexDocs: true,
        indexBlog: false,
        indexPages: false,
        docsRouteBasePath: "/docs",
        highlightSearchTermsOnTargetPage: true,
        explicitSearchResultPath: true,
      }),
    ],
  ],

  markdown: {
    mermaid: true,
    hooks: {
      onBrokenMarkdownLinks: "throw",
    },
  },

  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      image: "img/social-card.png",
      colorMode: {
        defaultMode: "light",
        respectPrefersColorScheme: true,
      },
      navbar: {
        title: "Autometa",
        logo: { alt: "Autometa", src: "img/mark.svg", width: 28, height: 28 },
        items: [
          { type: "docSidebar", sidebarId: "guide", position: "left", label: "Guide" },
          { type: "docSidebar", sidebarId: "howTo", position: "left", label: "How-to" },
          { type: "docSidebar", sidebarId: "reference", position: "left", label: "Reference" },
          { type: "docSidebar", sidebarId: "concepts", position: "left", label: "Concepts" },
          { type: "search", position: "right" },
          { type: "html", position: "right", className: "am-version", value: `v${version}` },
          { href: "https://github.com/bendat/autometa", label: "GitHub", position: "right" },
        ],
      },
      footer: {
        style: "light",
        copyright: [
          '<a href="https://github.com/Bendat/autometa">GitHub</a>',
          '<a href="https://www.npmjs.com/package/@autometa/autometa">npm</a>',
          '<a href="https://github.com/Bendat/autometa/blob/main/packages/autometa/CHANGELOG.md">Changelog</a>',
          "MIT licence",
        ].join(" · "),
      },
      prism: {
        // Two themes of five colours each (src/components/prism): text, muted, the accent, the report's green
        // and its blue-grey. Gherkin is not bundled with Prism's default set; there are many `gherkin` blocks.
        theme: lightCode,
        darkTheme: darkCode,
        additionalLanguages: ["gherkin", "bash", "json", "yaml", "diff"],
      },
    }),
};

module.exports = config;
