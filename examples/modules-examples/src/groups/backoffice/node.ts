import { slot } from "@autometa/autometa";

import { root } from "../../suite";

/**
 * The `backoffice` group, and its modules. This file is the group's whole node: its steps are in `autometa.steps.ts`,
 * and each module's steps import their module from here.
 *
 * Every module is declared here, not in its own file, so a run with `-m reports` still has `orders` in the tree. The
 * `orders` module has a submodule, `cancellations`, declared with `module.module(...)`.
 */
export const backoffice = root.group("backoffice", {
  state: { backofficeLoaded: slot<boolean>() },
});

export const reports = backoffice.module("reports", {
  state: {
    backofficeReportsSeen: slot<boolean>(),
    groupedSeen: slot<boolean>(),
  },
});

export const orders = backoffice.module("orders", {
  state: { backofficeOrdersSeen: slot<boolean>() },
});

export const cancellations = orders.module("cancellations", {
  state: { backofficeCancellationsSeen: slot<boolean>() },
});

export const { Given, Then, Before, After } = backoffice;
