import { DiagnosticError } from "@autometa/errors";

/** A child has a name a declaration keeps for itself. */
export const AM3701 = "AM3701";
/** What was given as a child, a list item or a declaration is not one. */
export const AM3702 = "AM3702";
/** A page was bound inside a `Locator`: a page is opened in a browser page. */
export const AM3703 = "AM3703";

/** A declaration that cannot be made or bound. */
export class UIError extends DiagnosticError {
  constructor(code: string, detail: string) {
    super(code, detail);
    this.name = "UIError";
  }
}
