import { slot } from "@autometa/autometa";
import { api } from "../node";
import { menu } from "./menu";

export const timing = api.module("timing", {
  // The moment the `Before` hook read, for the step to compare with its own.
  state: { startSeenByHook: slot<number>() },
  assertions: { facets: { menu } },
});
export const { Given, Then, Before, After } = timing;
