import { slot } from "@autometa/autometa";
import { api } from "../node";
import { menu } from "./menu";

export const timing = api.module("timing", {
  // The moment the `Before` hook read, for the step to compare with its own.
  state: { startSeenByHook: slot<number>() },
  assertions: { facets: { menu } },
  fixtures({ fixture }) {
    // One list for the feature file: every scenario adds when it began, and `AfterFeature` compares them.
    return { starts: fixture((): number[] => [], { scope: "feature" }) };
  },
});
export const { Given, Then, Before, AfterFeature } = timing;
