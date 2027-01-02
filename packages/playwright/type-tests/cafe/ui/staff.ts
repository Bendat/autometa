// The staff board's shape: what a barista sees. `roles` tells the preflight (UI-D) who can open each page.
import { button, by, checkbox, component, list, page, text } from "@autometa/playwright/ui";

export const Ticket = component("ticket", {
  number: text(by.testId("ticket-number")),
  drink: text(by.testId("ticket-drink")),
  start: button(by.role("button", { name: "Start" })),
  ready: button(by.role("button", { name: "Ready" })),
});

export const OrderBoard = page("order board", "/board", { tickets: list(Ticket, by.role("listitem")) }, { roles: ["barista"] });

export const StockRow = component("stock row", {
  available: checkbox(by.role("checkbox", { name: "Available" })),
});

export const StockPage = page("stock", "/board/stock", { drinks: list(StockRow, by.role("row")) }, { roles: ["barista"] });
