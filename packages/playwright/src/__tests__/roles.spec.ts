import { describe, expect, it } from "vitest";

import { act, defineRoles, participants, UIError } from "../ui";
import { create, fakeBrowser, fakeWorld } from "./fake-browser";

/* eslint-disable @typescript-eslint/no-explicit-any */

const cafeRoles = defineRoles("customer", "barista");
const matches = (regexps: readonly RegExp[], text: string): string | undefined =>
  regexps.map((regexp) => new RegExp(`^(?:${regexp.source})$`).exec(text)?.[0]).find((found) => found !== undefined);

describe("defineRoles", () => {
  it("keeps the names in order, and makes {participant} and {role}", () => {
    expect(cafeRoles.names).toEqual(["customer", "barista"]);
    expect(Object.isFrozen(cafeRoles.names)).toBe(true);
    expect(cafeRoles.participant.name).toBe("participant");
    expect(cafeRoles.role.name).toBe("role");
  });

  it("refuses no roles, an empty name and a name given twice", () => {
    expect(() => (defineRoles as any)()).toThrow(/AM3704: defineRoles\(...names\) needs at least one role name/);
    expect(() => defineRoles("customer", "")).toThrow(/a role name is a non-empty text/);
    expect(() => defineRoles("customer", "customer")).toThrow(/"customer" is named twice/);
  });

  it("{role} matches a role name, the longest first, and gives it as it is", () => {
    const roles = defineRoles("bar", "barista");
    expect(matches(roles.role.regexp, "barista")).toBe("barista");
    expect(matches(roles.role.regexp, "bar")).toBe("bar");
    expect(matches(roles.role.regexp, "manager")).toBeUndefined();
    expect(roles.role.transformer.call(undefined, "barista")).toBe("barista");
    expect(roles.role.resolve).toBeUndefined();
  });

  it("{role} refuses a name that is not a role", () => {
    expect(() => cafeRoles.role.transformer.call(undefined, "manager")).toThrow(/"manager" is not a role: the roles are customer, barista/);
  });

  it("{participant} matches I or a capitalised word, and its transformer keeps the text", () => {
    expect(matches(cafeRoles.participant.regexp, "I")).toBe("I");
    expect(matches(cafeRoles.participant.regexp, "Johnny")).toBe("Johnny");
    expect(matches(cafeRoles.participant.regexp, "johnny")).toBeUndefined();
    expect(cafeRoles.participant.transformer.call(undefined, "Johnny")).toBe("Johnny");
  });

  it("{participant} resolves the name to the scenario's participant", async () => {
    const browser = fakeBrowser();
    const { world } = fakeWorld(browser);
    const people = create(participants(cafeRoles, { roles: { customer: {}, barista: {} } }), world);
    people.bind("Johnny", "customer");
    const johnny = await cafeRoles.participant.resolve?.("Johnny", { participants: people });
    expect((johnny as any).name).toBe("Johnny");
    expect(johnny).toBe(await people.get("Johnny"));
  });

  it("{participant} says what to declare when the world has no participants", () => {
    expect(() => cafeRoles.participant.resolve?.("Johnny", {})).toThrow(UIError);
    expect(() => cafeRoles.participant.resolve?.("Johnny", { participants: {} })).toThrow(
      /AM3707: \{participant\} found no participants in the world: declare the fixture under that name/
    );
  });

  it("{participant}'s resolve names participants, so the suite tree prepares the fixture", () => {
    expect(String(cafeRoles.participant.resolve)).toMatch(/\bparticipants\b/);
  });
});

describe("act", () => {
  it("is a named action", () => {
    const signIn = act("sign in", () => undefined);
    expect(signIn.name).toBe("sign in");
    expect(Object.isFrozen(signIn)).toBe(true);
  });

  it("refuses an action with no name or no function", () => {
    expect(() => act("", () => undefined)).toThrow(/AM3704: act\(name, run\) needs a name/);
    expect(() => (act as any)("sign in")).toThrow(/act\("sign in", run\) needs a function/);
  });
});
