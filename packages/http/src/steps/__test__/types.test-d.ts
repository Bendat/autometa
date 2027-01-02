import { defineEnv, e } from "@autometa/env";
import { defineParameterType, defineSuite, type StepPack } from "@autometa/suite-tree";
import { debezium, nest, pubsubPush, type Message } from "../../envelopes";
import type { HTTP } from "../../http";
import type { HTTPResponse } from "../../http-response";
import { httpClient } from "../../runner";
import type { HttpSpec } from "../../spec";
import { absent, defineHttpSteps, httpOutcomeSteps, httpSteps } from "../index";

// Type-level tests: checked by `pnpm --filter @autometa/http type-check`.

declare const http: HTTP;

type PackNeed<P> = P extends StepPack<string, infer W, unknown, infer _S> ? W : never;

const drink = defineParameterType({
  name: "drink",
  regexp: /latte|espresso/,
  transformer: (text: string) => text,
});

// 1. Unanchored pack without parameterTypes attaches cleanly to a node providing `http`
export const basicPack = defineHttpSteps("basic", {
  responses: { order: "Place Order" },
  actions: {
    "I order {string}": {
      args: ["drink"],
      request: "POST /orders",
      body: { drink: "#(drink)" },
      storeAs: "order",
    },
  },
  checks: {
    "it is accepted": { response: "order", status: 201 },
  },
});

export const rootWithHttp = defineSuite({
  parameterTypes: [drink],
  fixtures() {
    return {
      http: httpClient({ baseUrl: "https://cafe.test" }),
      loyaltyApi: () => http,
    };
  },
});

export const ordersGroup = rootWithHttp.group("orders", {
  use: [basicPack, httpOutcomeSteps],
});

// 2. Pack state handle exposes typed read handle (get/has, no set)
const _orderRead: HTTPResponse<unknown> = basicPack.state.order.get();
const _orderHas: boolean = basicPack.state.order.has();
void _orderRead;
void _orderHas;
// @ts-expect-error pack state handle is read-only outside the pack
basicPack.state.order.set;

// 3. Invalid storeAs or response key is a compile error
defineHttpSteps("bad-keys", {
  responses: { order: "Order" },
  actions: {
    "I act": {
      request: "GET /orders",
      // @ts-expect-error "ordr" is not a declared response key
      storeAs: "ordr",
    },
  },
  checks: {
    "I check": {
      // @ts-expect-error "ordr" is not a declared response key
      response: "ordr",
      status: 200,
    },
  },
});

// 4. Node without `http` cannot attach `basicPack`
const bareRoot = defineSuite({});
// @ts-expect-error node lacks `http` required by `basic`
bareRoot.group("no-http", {
  use: [basicPack],
});

// 5. `.with({ http: "loyaltyApi" })` requires `app.loyaltyApi: HTTP`
const loyaltyPack = basicPack.with({ http: "loyaltyApi" });
export const groupWithLoyalty = rootWithHttp.group("loyalty", {
  use: [loyaltyPack],
});
// @ts-expect-error node lacks `app.loyaltyApi`
bareRoot.group("missing-loyalty", {
  use: [loyaltyPack],
});

// 6. Custom parameterTypes required by unanchored pack must be on attaching node
export const paramPack = defineHttpSteps("drinks", {
  parameterTypes: [drink],
  responses: { menu: "Menu" },
  actions: {
    "I check {drink}": {
      args: ["drink"],
      request: "GET /menu/{drink}",
      storeAs: "menu",
    },
  },
});
export const rootNoParams = defineSuite({
  fixtures() {
    return { http: httpClient({ baseUrl: "https://cafe.test" }) };
  },
});
// @ts-expect-error missing {drink} parameterType
rootNoParams.group("missing-param", {
  use: [paramPack],
});
export const withParamsGroup = rootWithHttp.group("with-params", {
  use: [paramPack],
});

// 7. Anchored pack infers node world inside escape functions
export const anchoredPack = defineHttpSteps(rootWithHttp, "anchored", {
  responses: { custom: "Custom" },
  actions: {
    "I run custom": {
      call: async ({ app }) => {
        const client: HTTP = app.loyaltyApi;
        return client.route("ping").get();
      },
      storeAs: "custom",
    },
  },
});

// 8. Spec literal operationId narrowing
const typedSpec = {
  name: "typed",
  hash: "sha256:t",
  match: () => undefined,
  operations: [
    { id: "createOrder", method: "post", path: "/orders" },
    { id: "getOrder", method: "get", path: "/orders/{id}" },
  ],
} as const satisfies HttpSpec;

export const specPack = defineHttpSteps("spec-pack", {
  spec: typedSpec,
  responses: { o: "Spec Order" },
  actions: {
    "I create via op": {
      operation: "createOrder",
      storeAs: "o",
    },
  },
});

// 8b. A spec given by its name in the config (D-175): the operation is a plain string, checked when the step first runs
export const namedSpecPack = defineHttpSteps("named-spec-pack", {
  spec: "cafe",
  responses: { o: "Named Spec Order" },
  actions: {
    "I create via a named op": {
      operation: "anyOperationId",
      storeAs: "o",
    },
  },
});
export const namedSpecListPack = defineHttpSteps("named-spec-list-pack", {
  specs: ["cafe", typedSpec],
  responses: { o: "Named Spec List Order" },
  actions: { "I create via the list": { operation: "anyOperationId", storeAs: "o" } },
});
export const namedSpecClient = httpClient({ baseUrl: "https://cafe.test", spec: "cafe" });
export const namedSpecObjectClient = httpClient({ baseUrl: "https://cafe.test", spec: typedSpec });
// @ts-expect-error a spec is an object or a name, not a number
export const badSpecClient = httpClient({ baseUrl: "https://cafe.test", spec: 7 });
declare const namedHttp: HTTP;
export const withNamedSpec: HTTP = namedHttp.withSpec("cafe").with({ spec: "cafe" });

// 9. Tier 1 httpSteps attachment & re-targeting types
export const technicalGroup = rootWithHttp.group("technical", {
  use: [httpSteps],
});
export const technicalLoyaltyGroup = rootWithHttp.group("technical-loyalty", {
  use: [httpSteps.with({ http: "loyaltyApi" })],
});
technicalGroup.Then("read-only response state is typed", () => {
  if (httpSteps.state.response.has()) {
    const res: HTTPResponse<unknown> = httpSteps.state.response.get();
    void res;
  }
  // @ts-expect-error state handles on StepPack are read-only
  httpSteps.state.response.set;
});
// @ts-expect-error node does not provide `http`
bareRoot.group("missing-http-tier1", {
  use: [httpSteps],
});
// @ts-expect-error node does not provide `loyaltyApi`
bareRoot.group("missing-loyalty-tier1", {
  use: [httpSteps.with({ http: "loyaltyApi" })],
});

const loyaltyCustomized = httpSteps.with({ http: "loyaltyApi" }).with({ fields: { "card id": "id" } });
rootWithHttp.group("custom-loyalty", { use: [loyaltyCustomized] });
// @ts-expect-error customization retains the loyalty client requirement
bareRoot.group("missing-custom-loyalty", {
  use: [loyaltyCustomized],
});
const topLoyalty = httpSteps.with({ http: "loyaltyApi", space: "top" }).with({ fields: {} });
// @ts-expect-error loyaltyApi is in app, not top
rootWithHttp.group("wrong-space", {
  use: [topLoyalty],
});
rootWithHttp.group("space-retarget", { use: [topLoyalty.with({ space: "app" })] });
rootWithHttp.group("client-retarget", { use: [topLoyalty.with({ http: "http" })] });

const onlyLoyalty = defineSuite({ fixtures() { return { loyaltyApi: () => http }; } });
const onlyHttp = defineSuite({ fixtures() { return { http: httpClient({ baseUrl: "https://cafe.test" }) }; } });
onlyLoyalty.group("custom-loyalty-only", { use: [loyaltyCustomized] });
// @ts-expect-error the chained pack requires loyaltyApi, not http
onlyHttp.group("wrong-client", {
  use: [loyaltyCustomized],
});

technicalGroup.Then("the request draft and the saved responses are not part of the state", () => {
  // @ts-expect-error the request draft is private to the pack (K1)
  httpSteps.state.draft;
  // @ts-expect-error the saved responses are private to the pack (K1)
  httpSteps.state.saved;
});

// 10. Inline escape functions are contextually typed from the anchor's world (PF-08)
export const typedEscapes = defineHttpSteps(rootWithHttp, "typed-escapes", {
  responses: { thing: "Thing" },
  actions: {
    "I send {string}": {
      args: ["drink"],
      request: "POST /things",
      path: ({ args, app }) => {
        const client: HTTP = app.loyaltyApi;
        void client;
        return { id: String(args["drink"]) };
      },
      query: ({ args, app }) => {
        const client: HTTP = app.loyaltyApi;
        void client;
        return { q: args["drink"] };
      },
      headers: ({ args, app }) => {
        const client: HTTP = app.loyaltyApi;
        void client;
        return { "x-drink": args["drink"] };
      },
      body: ({ args, app }) => {
        const client: HTTP = app.loyaltyApi;
        void client;
        return { drink: args["drink"] };
      },
      storeAs: "thing",
    },
    "I send a wrong body": {
      request: "POST /things",
      body: ({ app }) => {
        // @ts-expect-error the anchor's world has no `nope` fixture
        app.nope;
        return {};
      },
      storeAs: "thing",
    },
    "I send a template body": {
      request: "POST /things",
      body: { drink: "#(drink)", nested: { list: [1, "two", null, true] } },
      storeAs: "thing",
    },
  },
});

// 99. A function in a placeholder is synchronous: a function that answers with a promise is a type error.
export const syncFunctions = httpSteps.with({
  functions: {
    cents: (amount: string) => Math.round(Number(amount) * 100),
    shape: (value: string) => ({ value, parts: [value] }),
    nothing: () => undefined,
    // `absent` leaves the key out of the request, as `#notpresent` does in a feature.
    leaveOut: (flag: string) => (flag === "yes" ? absent : flag),
  },
});
// @ts-expect-error a promise is not a result a placeholder can use
export const asyncFunctions = httpSteps.with({ functions: { lookup: async () => ({ id: 7 }) } });
export const asyncMapped = defineHttpSteps("async-functions", {
  responses: { order: "Place Order" },
  // @ts-expect-error a promise is not a result a placeholder can use
  functions: { lookup: async () => "latte" },
});

// Envelopes (D-169, D-170): `message` is typed like `body`, and a check's function is handed the message.
const delivery = nest(pubsubPush({ subscription: "projects/p/subscriptions/s" }), debezium());

export const messagePack = defineHttpSteps("messages", {
  responses: { change: "Product Change" },
  envelope: delivery,
  actions: {
    "a change arrives": { request: "POST /products", message: { op: "c" }, attributes: { origin: "binlog" }, storeAs: "change" },
    "a made change arrives": {
      request: "POST /products",
      message: ({ args }) => ({ op: args["op"] }),
      attributes: ({ args }) => ({ origin: args["origin"] }),
      envelope: pubsubPush({ subscription: "projects/p/subscriptions/t" }),
      storeAs: "change",
    },
  },
  checks: {
    "it is applied": {
      response: "change",
      message: true,
      check: (_response, { message }) => {
        const read: Message | undefined = message;
        void read;
      },
    },
    "it is listed": { response: "change", message: { at: "receivedMessages[0]" }, contains: {} },
  },
});

export const technicalMessages = httpSteps.with({ envelope: delivery });

defineHttpSteps("bad-message", {
  responses: { change: "Change" },
  checks: {
    // @ts-expect-error `message` is true or { at }
    "it is applied": { response: "change", message: "yes", contains: {} },
  },
});

// Anchored packs take `clients` and `http`, and `with` keeps the anchor's world.
class AdminApi {
  readonly client = http;
}

const cafe = defineSuite({
  env: defineEnv({ CAFE_URL: e.url().default("https://cafe.test") }),
  fixtures() {
    return {
      http: httpClient({ baseUrl: "https://cafe.test" }),
      adminApi: () => new AdminApi(),
    };
  },
});

export const anchoredClients = defineHttpSteps(cafe, "anchored-clients", {
  clients: ["backOffice"],
  responses: { order: "Anchored Order" },
  actions: { "I order": { request: "POST /orders", storeAs: "order" } },
});
const _needsBackOffice: PackNeed<typeof anchoredClients> extends { readonly app: { readonly backOffice: HTTP } } ? true : false = true;
const _keepsAdmin: PackNeed<typeof anchoredClients> extends { readonly app: { readonly adminApi: AdminApi } } ? true : false = true;

export const anchoredSelector = defineHttpSteps(cafe, "anchored-selector", {
  http: (world) => {
    const _url: string = world.env.CAFE_URL;
    // @ts-expect-error the world has no such fixture
    world.app.menuApi;
    return world.app.adminApi.client;
  },
  responses: { order: "Selected Order" },
  actions: { "I order": { request: "POST /orders", storeAs: "order" } },
});

const retargeted = anchoredSelector.with({ http: "backOffice" });
const _keepsEnv: PackNeed<typeof retargeted>["env"]["CAFE_URL"] extends string ? true : false = true;
const _keepsApp: PackNeed<typeof retargeted>["app"] extends { readonly adminApi: AdminApi; readonly backOffice: HTTP } ? true : false = true;
const reselected = anchoredSelector.with({ http: (world) => world.app.adminApi.client });
const _keepsSelected: PackNeed<typeof reselected>["app"]["adminApi"] extends AdminApi ? true : false = true;
const listed = anchoredSelector.with({ clients: ["backOffice"] });
const _keepsListed: PackNeed<typeof listed>["app"] extends { readonly adminApi: AdminApi; readonly backOffice: HTTP } ? true : false = true;

defineHttpSteps("unanchored-selector", {
  // @ts-expect-error `http` is for anchored packs, whose world is known
  http: "backOffice",
  responses: { order: "Unanchored Order" },
});
// @ts-expect-error an unanchored pack is retargeted by a fixture's name
basicPack.with({ http: () => http });

// `storeAs` is optional, and checked when written.
defineHttpSteps("no-store", {
  responses: { order: "Unread Order" },
  actions: { "I ping": { request: "POST /ping" } },
});
defineHttpSteps("wrong-store", {
  responses: { order: "Wrong Order" },
  // @ts-expect-error no such response
  actions: { "I ping": { request: "POST /ping", storeAs: "nothing" } },
});
void [_needsBackOffice, _keepsAdmin, _keepsEnv, _keepsApp, _keepsSelected, _keepsListed];

// An unanchored pack's `clients` are the fixtures it needs.
const unanchoredClients = defineHttpSteps("unanchored-clients", {
  clients: ["backOffice"],
  responses: { order: "Listed Order" },
});
const _listedNeed: PackNeed<typeof unanchoredClients> extends { readonly app: { readonly backOffice: HTTP } } ? true : false = true;
void _listedNeed;
