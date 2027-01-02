import type { Page } from "@playwright/test";

import { on, type AnyDecl } from "../ui";
import { fakePage } from "./fake-page";

/** The path a declaration goes by in a report, read through the bound element, as a user of the package sees it. */
export const pathOf = (declaration: AnyDecl): string => (on(fakePage().page as Page, declaration) as { path: string }).path;
