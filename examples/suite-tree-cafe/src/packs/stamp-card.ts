import { defineStepPack, need, slot } from "@autometa/core";
import type { Http } from "../http";

/** What the pack keeps for the scenario: where the card lives and how many stamps it holds. */
export interface StampCard {
  readonly url: string;
  readonly stamps: number;
}

/**
 * A pack of steps about a loyalty stamp card. It could come from a package: it says what it needs of the node it is
 * attached to (an `http` client in the world) and it keeps a slot of its own, `card`, that only its steps use.
 *
 * - `need<{ http: Http }>()` is checked where the pack is attached (`use: [stampCard]`): a node whose world has no
 *   `http` is a compile error that names it.
 * - `state: { card: slot<StampCard>() }` is private. Its steps read and write it through `state` in this callback; it
 *   is never on the world, and every scenario starts with it empty. Other code reaches it through `stampCard.state.card`.
 */
export const stampCard = defineStepPack(
  "stamp-card",
  { requires: { world: need<{ http: Http }>() }, state: { card: slot<StampCard>() } },
  ({ Given, When, Then, state }) => {
    Given("a new stamp card", ({ http }) => {
      state.card.set({ url: http.get("/stamps").body.url, stamps: 0 });
    });

    When("the barista stamps the card {int} times", (times: number) => {
      const card = state.card.get();
      state.card.set({ ...card, stamps: card.stamps + times });
    });

    Then("the card has {int} stamps", (stamps: number, { ensure }) => {
      ensure(state.card.get().stamps).toBe(stamps);
    });

    Then("the card lives at {string}", (url: string, { ensure }) => {
      ensure(state.card.get().url).toBe(url);
    });

    Then("no card has been started", ({ ensure }) => {
      ensure(state.card.has()).toBe(false);
    });
  }
);
