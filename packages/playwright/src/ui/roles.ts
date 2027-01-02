import { defineParameterType, type ParameterType } from "@autometa/suite-tree";

import { AM3704, AM3707, UIError } from "./errors";
import { isParticipants, type Participant, type Participants } from "./participants";

/**
 * The roles of a node's scenarios, as a vocabulary (like a menu of drinks): declared once, before the node, because the
 * node's `parameterTypes` need them. List both parameter types on the node that declares the `participants` fixture:
 * `parameterTypes: [roles.participant, roles.role]`.
 */
export interface Roles<R extends string> {
  /** The role names, in the order they were given. */
  readonly names: readonly R[];
  /**
   * `{participant}`: a name in the step text ("Johnny", or "I"), which the step receives as that scenario's participant,
   * their browser open. It needs the `participants` fixture, under that name, in the world.
   */
  readonly participant: ParameterType<"participant", Participant<R>>;
  /** `{role}`: one of the role names, typed as their union. */
  readonly role: ParameterType<"role", R>;
}

/** What `{participant}` matches: "I", or a capitalised word. */
const PARTICIPANT_NAME = /I|[A-Z][a-z]+/;

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `{participant}`'s `resolve`: the name, looked up in the scenario's participants, whose browser it opens. */
const resolveParticipant = <R extends string>(name: string, participants: Participants<R> | undefined): Promise<Participant<R>> => {
  if (!isParticipants(participants)) {
    throw new UIError(
      AM3707,
      `{participant} found no participants in the world: declare the fixture under that name, ` +
        `fixtures() { return { participants: participants(roles, { ... }) }; }, on the node or one above it.`
    );
  }
  return participants.get(name);
};

/**
 * Declares the roles a node's participants can have, and the `{participant}` and `{role}` parameter types typed by them.
 *
 * @example
 * export const cafeRoles = defineRoles("customer", "barista");
 * export const shop = root.group("shop", {
 *   playwright: ["context"],
 *   parameterTypes: [cafeRoles.participant, cafeRoles.role],
 *   fixtures() {
 *     return { participants: participants(cafeRoles, { roles: { customer: {}, barista: {} } }) };
 *   },
 * });
 */
export function defineRoles<const R extends string>(...names: readonly [R, ...R[]]): Roles<R> {
  if (names.length === 0) {
    throw new UIError(AM3704, "defineRoles(...names) needs at least one role name.");
  }
  const seen = new Set<string>();
  for (const name of names) {
    if (typeof name !== "string" || name.trim() === "") {
      throw new UIError(AM3704, `defineRoles(...names): a role name is a non-empty text, not ${JSON.stringify(name)}.`);
    }
    if (seen.has(name)) {
      throw new UIError(AM3704, `defineRoles(...names): "${name}" is named twice.`);
    }
    seen.add(name);
  }
  const isRole = (text: string): text is R => seen.has(text);
  // The longest first, so a role whose name starts another's is not matched short.
  const alternatives = [...names].sort((a, b) => b.length - a.length).map(escape);
  const participant = defineParameterType({
    name: "participant",
    regexp: PARTICIPANT_NAME,
    transformer: (name: string) => name,
    // The suite tree prepares the fixtures a `resolve` names in its text: this one names `participants`.
    resolve: (name, { participants }: { readonly participants: Participants<R> }) => resolveParticipant(name, participants),
  });
  const role = defineParameterType({
    name: "role",
    regexp: new RegExp(alternatives.join("|")),
    transformer: (text: string): R => {
      if (!isRole(text)) {
        throw new UIError(AM3704, `"${text}" is not a role: the roles are ${names.join(", ")}.`);
      }
      return text;
    },
  });
  return Object.freeze({ names: Object.freeze([...names]), participant, role });
}
