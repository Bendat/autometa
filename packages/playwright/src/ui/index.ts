// `@autometa/playwright/ui`: describe pages with components. Locators, elements, components, pages and lists are values;
// `on` resolves one in a Playwright page. Participants are named users with a role and a browser context each.
export { by } from "./locators";
export type { AriaRole, By, ByRoleOptions, LocatorSpec } from "./locators";
export { button, checkbox, component, element, input, link, list, page, select, text } from "./declarations";
export type {
  AnyDecl,
  ChildDecl,
  Children,
  ComponentDecl,
  DeclBase,
  DeclKind,
  ElementDecl,
  ElementKind,
  ListDecl,
  NoReserved,
  PageDecl,
  PageOptions,
  PageReserved,
  PathParams,
  Reserved,
} from "./declarations";
export { on } from "./bound";
export type {
  Bound,
  BoundComponent,
  BoundList,
  BoundPage,
  Button,
  Checkbox,
  Element,
  ElementOf,
  Input,
  Link,
  Located,
  Select,
  Text,
  UIElement,
} from "./bound";
export { state } from "./state";
export type { StateName, StatesFor, UIState } from "./state";
export { act } from "./action";
export type { Action } from "./action";
export { defineRoles } from "./roles";
export type { Roles } from "./roles";
export { participants } from "./participants";
export type { DeviceName, Participant, Participants, ParticipantsOptions, RoleOptions } from "./participants";
export { locatorMatchers } from "./matchers";
export type { Locatable, LocatorMatchers, PageSubject, SeeOptions } from "./matchers";
export { AM3701, AM3702, AM3703, AM3704, AM3705, AM3706, AM3707, UIError } from "./errors";
