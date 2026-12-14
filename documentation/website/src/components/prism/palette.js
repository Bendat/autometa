// The code colours of the site: five per theme, taken from the report (packages/report/src/app/styles.css).
// Text, muted (comments), accent (keywords), string (the report's --passed) and data (the report's --data).
// Every colour clears WCAG AA (4.5:1) on its block background, in both themes.

/** @typedef {{ background: string, text: string, muted: string, accent: string, string: string, data: string }} Palette */

/** @type {Palette} */
const light = {
  background: "#f5f6f8",
  text: "#1d2127",
  muted: "#59616c",
  accent: "#4f46e5",
  string: "#287548",
  data: "#4b6584",
};

/** @type {Palette} */
const dark = {
  background: "#1a1d21",
  text: "#e6e8eb",
  muted: "#a2aab4",
  accent: "#a5b4fc",
  string: "#6ec793",
  data: "#8fa9c8",
};

/**
 * Builds a prism-react-renderer theme from one palette.
 * @param {Palette} p
 * @returns {import("prism-react-renderer").PrismTheme}
 */
function buildTheme(p) {
  return {
    plain: { color: p.text, backgroundColor: p.background },
    styles: [
      { types: ["comment", "prolog", "doctype", "cdata"], style: { color: p.muted } },
      {
        // Keywords, and the Gherkin keywords (`Feature:`, `Scenario:`, `Given`, `When`, `Then`), and tags in markup.
        types: ["keyword", "atrule", "selector", "tag", "rule"],
        style: { color: p.accent },
      },
      {
        types: ["string", "char", "attr-value", "template-string", "url", "regex", "pystring", "inserted"],
        style: { color: p.string },
      },
      {
        types: ["number", "boolean", "constant", "symbol", "class-name", "builtin", "attr-name", "variable", "th"],
        style: { color: p.data },
      },
      { types: ["deleted"], style: { color: p.muted } },
      // Plain text in places Prism calls something else: the title after `Feature:`, table cells, JSON and YAML keys.
      { types: ["punctuation", "operator", "function", "property", "td", "key", "important", "plain"], style: { color: p.text } },
    ],
  };
}

module.exports = { light, dark, buildTheme };
