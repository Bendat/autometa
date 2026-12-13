// The accent palette. A team sets its default in the report's config (`accent: "orange"`); a reader
// can try others with the header picker, which is remembered. Precedence: `?accent=<name>`, then
// the stored pick, then the config, then indigo. The accent marks interaction only (links, focus,
// selection), never status.
import { computed, effect, signal } from "@preact/signals";

import { ACCENTS, type AccentTheme } from "./accent-palette.js";
import { config } from "./state.js";

export { ACCENTS };

const KEY = "autometa-accent";
const fromUrl = signal(new URLSearchParams(location.search).get("accent"));
const stored = (() => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
})();

/** The reader's own pick (the header picker), or null to follow the config. */
export const accentPick = signal<string | null>(
  stored && ACCENTS[stored] ? stored : null
);
export const accent = computed(
  () =>
    [fromUrl.value, accentPick.value, config.value.accent].find(
      (name): name is string => !!name && !!ACCENTS[name]
    ) ?? "indigo"
);

export function pickAccent(name: string): void {
  fromUrl.value = null;
  accentPick.value = name;
  try {
    localStorage.setItem(KEY, name);
  } catch {
    // Private mode: the pick lasts for the visit.
  }
}

let tag: HTMLStyleElement | null = null;
effect(() => {
  const palette = ACCENTS[accent.value];
  if (!palette) {
    tag?.remove();
    tag = null;
    return;
  }
  tag ??= document.head.appendChild(document.createElement("style"));
  const vars = (theme: AccentTheme): string =>
    `--accent: ${theme.accent}; --accent-text: ${theme.text}; --accent-soft: ${theme.soft}; --sel: ${theme.sel};`;
  tag.textContent = `:root { ${vars(
    palette.light
  )} } [data-theme="dark"] { ${vars(palette.dark)} }`;
});
