import { DiagnosticError } from "@autometa/errors";

/** A child has a name a declaration keeps for itself. */
export const AM3701 = "AM3701";
/** What was given as a child, a list item or a declaration is not one. */
export const AM3702 = "AM3702";
/** A page was bound inside a `Locator`: a page is opened in a browser page. */
export const AM3703 = "AM3703";
/** Roles or participants were declared wrongly: no roles, a role named twice, an unknown role or device. */
export const AM3704 = "AM3704";
/** A step named a participant that is not bound in the scenario. */
export const AM3705 = "AM3705";
/** A role's saved sign-in failed: its action threw, or its `storageState` file cannot be read. */
export const AM3706 = "AM3706";
/** A participant's browser could not be opened: no browser to open it in, or no `participants` fixture in the world. */
export const AM3707 = "AM3707";

/** A declaration that cannot be made or bound, or a participant that cannot act. */
export class UIError extends DiagnosticError {
  constructor(code: string, detail: string, options: { readonly cause?: unknown } = {}) {
    super(code, detail, options.cause === undefined ? {} : { cause: options.cause });
    this.name = "UIError";
  }
}
