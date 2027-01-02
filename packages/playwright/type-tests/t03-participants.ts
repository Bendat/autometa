// UI-B claims: roles are a typed vocabulary; every role is configured; personas name real roles; `{participant}` and
// `{role}` reach handlers typed; the fixture is at the top of the world; devices and sign-in are checked.
import type { BrowserContext, Page } from "@playwright/test";
import { defineParameterType, defineSuite, type ParameterType } from "@autometa/suite-tree";
import {
  act,
  defineRoles,
  participants,
  type Action,
  type DeviceName,
  type Participant,
  type Participants,
  type Roles,
  type Text,
} from "@autometa/playwright/ui";
import { claim, type Equal } from "./expect";
import { cafeRoles, Given, When } from "./cafe/suite";
import { MenuPage } from "./cafe/ui/customer";

type CafeRole = "customer" | "barista";

// 1. defineRoles keeps the names as a union; the parameter types carry it.
claim<Equal<typeof cafeRoles, Roles<CafeRole>>>();
claim<Equal<typeof cafeRoles.names, readonly CafeRole[]>>();

// 2. `{participant}` and `{role}` arrive typed, and the fixture sits at the top of the world.
Given("t03 {word} works here as a {role}", (name, role, { participants: people }) => {
  claim<Equal<typeof role, CafeRole>>();
  claim<Equal<typeof people, Participants<CafeRole>>>();
  people.bind(name, role);
  people.bind(name, "barista", { device: "iPhone 15" });
  // @ts-expect-error: not one of the node's roles
  people.bind(name, "manager");
  // @ts-expect-error: not a device Playwright describes
  people.bind(name, role, { device: "Nokia 3310" });
  claim<Equal<typeof people.default, Participant<CafeRole>>>();
  claim<Equal<typeof people.names, readonly string[]>>();
  claim<Equal<ReturnType<typeof people.get>, Promise<Participant<CafeRole>>>>();
});
When("t03 {participant} hands over to {participant}", (from, to) => {
  claim<Equal<typeof from, Participant<CafeRole>>>();
  claim<Equal<typeof to.role, CafeRole>>();
  claim<Equal<typeof from.page, Page>>();
  claim<Equal<typeof from.context, BrowserContext>>();
  claim<Equal<typeof from.name, string>>();
  // A participant binds a declaration in their own browser.
  claim<Equal<typeof to.on, Participant<CafeRole>["on"]>>();
  claim<Equal<ReturnType<typeof from.on<typeof MenuPage.basket.count>>, Text>>();
});

// 3. Every role must be configured, and only those; personas and the default name real roles.
const shopRoles = defineRoles("customer", "barista");
const signIn = act("sign in", () => undefined);
claim<Equal<typeof signIn, Action>>();
const tree = defineSuite({
  playwright: ["context"],
  parameterTypes: [shopRoles.participant, shopRoles.role],
  fixtures() {
    return {
      participants: participants(shopRoles, {
        roles: { customer: { signIn }, barista: { signIn: ".auth/barista.json" } },
        personas: { Johnny: "customer", Sara: "barista" },
        default: { name: "a visitor", role: "customer" },
      }),
    };
  },
});
void tree;
// @ts-expect-error: the barista role is not configured
participants(shopRoles, { roles: { customer: {} } });
// @ts-expect-error: a persona's role must be one of the roles
participants(shopRoles, { roles: { customer: {}, barista: {} }, personas: { Johnny: "manager" } });
// @ts-expect-error: the default participant's role must be one of the roles
participants(shopRoles, { roles: { customer: {}, barista: {} }, default: { name: "a visitor", role: "manager" } });
// @ts-expect-error: sign-in is an action or a storageState file, not credentials
participants(shopRoles, { roles: { customer: { signIn: { email: "j@example.com" } }, barista: {} } });
// @ts-expect-error: a role's context options leave the base URL and the sign-in state to the role
participants(shopRoles, { roles: { customer: { context: { storageState: ".auth/customer.json" } }, barista: {} } });
participants(shopRoles, { roles: { customer: { context: { locale: "fr-FR" }, patience: "5s" }, barista: {} } });
// @ts-expect-error: at least one role
defineRoles();

// 4. Devices by name: only the names Playwright describes, though `devices` has an index signature.
claim<Equal<string extends DeviceName ? true : false, false>>();
const tablet: DeviceName = "iPad (gen 7) landscape";
void tablet;
// @ts-expect-error: a custom device goes in `context`
participants(shopRoles, { roles: { customer: { device: "Nokia 3310" }, barista: {} } });

// 5. How defineRoles builds `{participant}` and `{role}`: the name stays text in the transformer, and `resolve` looks it
//    up in the scenario's participants. `{role}` needs no world: no `resolve`.
const names = ["customer", "barista"] as const;
const isCafeRole = (name: string): name is CafeRole => (names as readonly string[]).includes(name);
const participantType = defineParameterType({
  name: "participant",
  regexp: /I|[A-Z][a-z]+/,
  transformer: (name: string) => name,
  resolve: (name, { participants: people }: { readonly participants: Participants<CafeRole> }) => {
    claim<Equal<typeof name, string>>();
    return people.get(name);
  },
});
claim<Equal<typeof participantType, Roles<CafeRole>["participant"]>>();
claim<Equal<Roles<CafeRole>["participant"], ParameterType<"participant", Participant<CafeRole>>>>();
claim<Equal<(typeof participantType)["~out"], Participant<CafeRole>>>();
const roleType = defineParameterType({
  name: "role",
  regexp: new RegExp(names.join("|")),
  transformer: (name: string): CafeRole => {
    if (!isCafeRole(name)) throw new Error(`"${name}" is not a role`);
    return name;
  },
});
claim<Equal<typeof roleType, Roles<CafeRole>["role"]>>();

// The fixture brings the locator matchers to `ensure`, with nothing declared in `assertions`.
When("t03 {participant} sees the basket", (me, { ensure }) => {
  claim<Equal<ReturnType<ReturnType<typeof ensure<typeof me.page>>["toHaveTitle"]> extends PromiseLike<unknown> ? true : false, true>>();
  void ensure(me.on(MenuPage).basket.count).toBeVisible();
  // @ts-expect-error: a text is not something to look at
  void ensure("Latte").toBeVisible();
});
