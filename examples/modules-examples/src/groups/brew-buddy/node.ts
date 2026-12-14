import { slot } from "@autometa/autometa";

import { root } from "../../suite";
import { BrewBuddyApp } from "./app";
import { BrewBuddyService } from "./services/brew-buddy-service";

/**
 * The `brew-buddy` group, and its two modules. This file is the group's whole node: its steps are in
 * `autometa.steps.ts`, and each module's steps import their module from here.
 *
 * The group's `brewBuddyApp` fixture is the app this group's scenarios get. It is built on the root's `audit` fixture,
 * so `app.audit` is the same log for every node of the scenario.
 */
export const brewBuddy = root.group("brew-buddy", {
  state: { brewBuddyLoaded: slot<boolean>() },
  fixtures() {
    return {
      brewBuddyApp: ({ app }) => new BrewBuddyApp(new BrewBuddyService(), app.audit),
    };
  },
});

export const menu = brewBuddy.module("menu", {
  state: { brewBuddyMenuSeen: slot<boolean>() },
});

export const orders = brewBuddy.module("orders", {
  state: { brewBuddyOrdersSeen: slot<boolean>() },
});

export const { Given, When, Then, Before, After } = brewBuddy;
