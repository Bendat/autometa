// The accent palette. The report has one accent, chosen when it is built: `--accent`, or
// `reporting.report.accent` in the project's config, put in the file as `config.accent`; indigo when
// neither is set. The page has no picker, so nothing here is remembered per reader. The accent marks
// interaction only (links, focus, selection), never status.
import { computed, effect } from "@preact/signals";

import { ACCENTS, DEFAULT_ACCENT, type AccentTheme } from "./accent-palette.js";
import { config } from "./state.js";

export const accent = computed(() => {
  const name = config.value.accent;
  return name !== undefined && Object.hasOwn(ACCENTS, name)
    ? name
    : DEFAULT_ACCENT;
});

let tag: HTMLStyleElement | null = null;
effect(() => {
  const palette = ACCENTS[accent.value];
  tag ??= document.head.appendChild(document.createElement("style"));
  const vars = (theme: AccentTheme): string =>
    `--accent: ${theme.accent}; --accent-text: ${theme.text}; --accent-soft: ${theme.soft}; --sel: ${theme.sel};`;
  tag.textContent = `:root { ${vars(
    palette.light
  )} } [data-theme="dark"] { ${vars(palette.dark)} }`;
});
