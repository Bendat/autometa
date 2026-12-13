import { PANEL_API_VERSION, type PanelModule } from "./types.js";

/** The variable a panel bundle assigns its exports to. The app runs the script and reads it. */
export const PANEL_GLOBAL = "__autometaPanel";

/** What a module is checked as: the exports object the bundle evaluates to. */
export type PanelModuleCheck =
  | { readonly ok: true; readonly module: PanelModule }
  | { readonly ok: false; readonly message: string };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/**
 * Whether a module's exports are a panel module this report can run: a default export with a
 * `register` function and an `apiVersion` this report offers. The build checks it (so a refused
 * module stops the build, AM3411) and the app checks it again (a report built by another version).
 * `file` is how the message names the module.
 */
export function checkPanelModule(
  exports: unknown,
  file: string
): PanelModuleCheck {
  const value = isObject(exports) ? exports.default : undefined;
  if (!isObject(value) && typeof value !== "function") {
    return {
      ok: false,
      message: `${file} has no default export. A panel module exports { apiVersion: ${PANEL_API_VERSION}, register(api) { ... } } as its default.`,
    };
  }
  const declared = (value as Record<string, unknown>).apiVersion;
  if (declared === undefined) {
    return {
      ok: false,
      message: `${file} does not declare the panel API version it was written for. Add apiVersion: ${PANEL_API_VERSION} to its default export.`,
    };
  }
  if (declared !== PANEL_API_VERSION) {
    return {
      ok: false,
      message: `${file} was written for panel API version ${String(
        declared
      )}, and this report offers version ${PANEL_API_VERSION}. Use the @autometa/report the panel was written for, or update the panel.`,
    };
  }
  if (typeof (value as Record<string, unknown>).register !== "function") {
    return {
      ok: false,
      message: `${file} has no register(api) function in its default export.`,
    };
  }
  return { ok: true, module: value as unknown as PanelModule };
}
