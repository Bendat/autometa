---
title: "A second service"
sidebar_label: "11 A second service"
description: "Give an area that calls another service a group of its own, with a client, a key and a required variable."
slug: /guide/a-second-service
---

# A second service

By the end of this chapter the loyalty area has a group of its own, which calls a second service with a key of its own and replaces the client it inherits.

## A group for a second service

The loyalty service is a different service, at its own address, behind its own key. Its group says so, and nothing outside the group changes.

```ts title="src/glue/loyalty/node.ts" file=examples/cafe-guide/src/glue/loyalty/node.ts region=loyalty-node
/**
 * The `loyalty` group talks to the loyalty service and needs its key. The root declares the key optional; here it becomes
 * required. When a profile has no key, `requires` keeps every scenario of the group from running, and each is reported as
 * pending with the reason.
 */
export const loyalty = root.group("loyalty", {
  env: (parent) => ({ CAFE_LOYALTY_KEY: parent.CAFE_LOYALTY_KEY.required() }),
  requires: ["CAFE_LOYALTY_KEY"],
  state: { card: response<HTTPResponse<LoyaltyCard>>("Look Up Card") },
  fixtures({ fixture, layers, override }) {
    return layers(
      {
        // Every call in the group goes to the loyalty service. The client is derived from the root's, so it records and masks
        // as that one does. The café's `api-key` belongs to the café's address and is not sent to this one, so the loyalty key
        // is given here, with the address it belongs to. The café's OpenAPI document does not describe this service.
        http: override(({ http, env, app }) =>
          http
            .with({ baseUrl: env.LOYALTY_URL ?? app.cafe.loyaltyUrl, headers: { "x-loyalty-key": env.CAFE_LOYALTY_KEY } })
            .withSpec(null)
        ),
      },
      { cards: fixture(({ http }) => new LoyaltyCards(http)) }
    );
  },
});
export const { Given, When, Then } = loyalty;
```

The node imports `LoyaltyCards` and its `LoyaltyCard` type from `../../lib/loyalty/loyalty-cards`, a class shown below. The root declared `CAFE_LOYALTY_KEY` as optional. The group makes it required, and `requires` keeps the group's scenarios from running on a machine that has no key.

`override` replaces a fixture the node inherits, so `http` in this group is the loyalty client, derived from the root's with `with`. A client's credentials belong to its base URL. The loyalty service is at another origin (here, another port), so the café's `api-key` is not sent to it. Its own key is given in the same `with` as its address, and is sent. [Credentials and other origins](../../reference/api/http-client.md#credentials-and-other-origins) says what counts as a credential, and how to send one elsewhere on purpose.

<details>
<summary><code>src/glue/loyalty/node.ts</code>, whole</summary>

```ts title="src/glue/loyalty/node.ts" file=examples/cafe-guide/src/glue/loyalty/node.ts
import { response, type HTTPResponse } from "@autometa/autometa";
import { LoyaltyCards, type LoyaltyCard } from "../../lib/loyalty/loyalty-cards";
import { root } from "../../suite";

/**
 * The `loyalty` group talks to the loyalty service and needs its key. The root declares the key optional; here it becomes
 * required. When a profile has no key, `requires` keeps every scenario of the group from running, and each is reported as
 * pending with the reason.
 */
export const loyalty = root.group("loyalty", {
  env: (parent) => ({ CAFE_LOYALTY_KEY: parent.CAFE_LOYALTY_KEY.required() }),
  requires: ["CAFE_LOYALTY_KEY"],
  state: { card: response<HTTPResponse<LoyaltyCard>>("Look Up Card") },
  fixtures({ fixture, layers, override }) {
    return layers(
      {
        // Every call in the group goes to the loyalty service. The client is derived from the root's, so it records and masks
        // as that one does. The café's `api-key` belongs to the café's address and is not sent to this one, so the loyalty key
        // is given here, with the address it belongs to. The café's OpenAPI document does not describe this service.
        http: override(({ http, env, app }) =>
          http
            .with({ baseUrl: env.LOYALTY_URL ?? app.cafe.loyaltyUrl, headers: { "x-loyalty-key": env.CAFE_LOYALTY_KEY } })
            .withSpec(null)
        ),
      },
      { cards: fixture(({ http }) => new LoyaltyCards(http)) }
    );
  },
});
export const { Given, When, Then } = loyalty;
```

</details>

The second layer adds `cards`, which reads the group's `http`. What it builds is an ordinary class, in `lib/`:

```ts title="src/lib/loyalty/loyalty-cards.ts" file=examples/cafe-guide/src/lib/loyalty/loyalty-cards.ts
import type { HTTP, HTTPResponse } from "@autometa/autometa";

/** What the loyalty service answers to `GET /cards/<holder>`. */
export interface LoyaltyCard {
  readonly holder: string;
  readonly stamps: number;
}

/** The loyalty service's cards. It is given its client, so it says nothing about where the service is or who may call it. */
export class LoyaltyCards {
  constructor(private readonly http: HTTP) {}

  /** The whole response, so a step sees the status before it reads the card: a 503 is not a card. */
  cardOf(holder: string): Promise<HTTPResponse<LoyaltyCard>> {
    return this.http.route("cards", holder).returns<LoyaltyCard>().get();
  }
}
```

The class is given its client, and the node does the wiring. `cardOf` answers with the whole response and not the card alone, because a service that answers `503` has sent no card. The step checks the status, then reads the body.

```ts title="src/glue/loyalty/loyalty.steps.ts" file=examples/cafe-guide/integration/stages/second-service/src/glue/loyalty/loyalty.steps.ts
import { Then, When } from "#groups/loyalty";

When("I look up the card of {word}", async (holder: string, { app, state }) => {
  state.card = await app.cards.cardOf(holder);
});

Then("the card shows {int} stamps for {word}", (stamps: number, holder: string, { state, ensure }) => {
  ensure(state.card).toHaveStatus(200);
  ensure(state.card.data).toEqual({ holder, stamps });
});
```

```gherkin title="src/features/loyalty/loyalty.feature" file=examples/cafe-guide/src/features/loyalty/loyalty.feature
Feature: Loyalty cards

  Scenario: A customer's card shows her stamps
    When I look up the card of Maya
    Then the card shows 4 stamps for Maya
```

This is what the report holds for the call the scenario makes. The loyalty key is there, masked, and the café's is not:

```text title="The call, as the report shows it" output=capture-loyalty
GET http://127.0.0.1:41873/cards/Maya
> x-loyalty-key: ‹CAFE_LOYALTY_KEY›

200 OK (5 ms)
< connection: keep-alive
< content-type: application/json
< date: Mon, 14 Dec 2026 12:00:00 GMT
< keep-alive: timeout=5
< transfer-encoding: chunked

{"holder":"Maya","stamps":4}
```

## Run it

```bash
pnpm exec autometa list --groups --modules
```

```text title="Output" output=list-loyalty
Profile: default

Groups:
  loyalty  1 feature, 1 scenario
  orders  2 features, 2 scenarios

Modules:
  orders/takeaway  1 feature, 1 scenario

Outside any group: 11 features, 15 scenarios
```

The folder declared the group, and the config did not change. Run it:

```bash
pnpm exec autometa run --standalone -g loyalty
```

```text title="Output" output=run-loyalty
Feature: Loyalty cards
  ✓ Scenario: A customer's card shows her stamps (5 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 300 ms
```

## What you have now

- A group with its own client, its own key and a required variable.
- A class in `src/lib/` that is given its client, and steps that check the status of what it answers.
- The files `src/features/loyalty/loyalty.feature`, `src/glue/loyalty/node.ts`, `src/glue/loyalty/loyalty.steps.ts` and `src/lib/loyalty/loyalty-cards.ts`.

## Next

[Hooks and tags](./hooks-and-tags.md) runs code around scenarios, and chooses which scenarios run.
