// The accent palette as plain data. Its names are the config's accents (`REPORT_ACCENTS` in @autometa/config):
// the type below keeps the two lists equal, and a spec checks the order.
// Two tokens per theme:
//   accent: fills and marks (logo, focus rings, selection markers, bars, chart lines); a graphic, so 3:1 on every surface;
//   text:   links and accent-coloured text; 4.5:1 on every surface, and on the accent's own soft and selection tints.
// soft and sel are clean tints of the hue; every text colour stays at 4.5:1 on them.
import type { ReportAccent } from "@autometa/config";

export interface AccentTheme {
  accent: string;
  text: string;
  soft: string;
  sel: string;
}
export interface Accent {
  light: AccentTheme;
  dark: AccentTheme;
}
/** The accent a report has when none is set. */
export const DEFAULT_ACCENT: ReportAccent = "indigo";

export const ACCENTS: Record<ReportAccent, Accent> = {
  indigo: {
    light: {
      accent: "#4a5bd4",
      text: "#3f4fc4",
      soft: "#eef0fc",
      sel: "#e9ecfb",
    },
    dark: {
      accent: "#9aa5ff",
      text: "#9aa5ff",
      soft: "#232843",
      sel: "#262b45",
    },
  },
  blue: {
    light: {
      accent: "#2b7bd6",
      text: "#1f65b6",
      soft: "#eef5fc",
      sel: "#e6f0fb",
    },
    dark: {
      accent: "#6aa8ee",
      text: "#6aa8ee",
      soft: "#25303e",
      sel: "#2a394a",
    },
  },
  cyan: {
    light: {
      accent: "#0b8fae",
      text: "#0b6e87",
      soft: "#eaf6f9",
      sel: "#e1f2f6",
    },
    dark: {
      accent: "#3fb9da",
      text: "#3fb9da",
      soft: "#1b323a",
      sel: "#1d3a44",
    },
  },
  ink: {
    light: {
      accent: "#3b4a7a",
      text: "#2f3b63",
      soft: "#f0f2f7",
      sel: "#e8ebf3",
    },
    dark: {
      accent: "#aab6dc",
      text: "#aab6dc",
      soft: "#2a2e38",
      sel: "#30353f",
    },
  },
  plum: {
    light: {
      accent: "#b052c2",
      text: "#93379f",
      soft: "#faf2fb",
      sel: "#f6e8f8",
    },
    dark: {
      accent: "#d188dd",
      text: "#d188dd",
      soft: "#342c3b",
      sel: "#3f3247",
    },
  },
  magenta: {
    light: {
      accent: "#d6369a",
      text: "#b3257e",
      soft: "#fdf1f8",
      sel: "#fbe6f2",
    },
    dark: {
      accent: "#e87fc2",
      text: "#e87fc2",
      soft: "#372b38",
      sel: "#433141",
    },
  },
  orange: {
    light: {
      accent: "#e8560b",
      text: "#bd3f0b",
      soft: "#fff4ec",
      sel: "#ffece0",
    },
    dark: {
      accent: "#fa8443",
      text: "#fa8443",
      soft: "#392b24",
      sel: "#473025",
    },
  },
};
