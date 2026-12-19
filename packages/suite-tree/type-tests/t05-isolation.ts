// Claim 5: isolation. A step on group A cannot see group B's fixtures, state, env, parameter types or matchers.
// Siblings do not leak. The root's base never shadows what a group adds (the builder's app() problem, T2).
import type { Assert, Equal } from './schema';
import type { WorldOf } from '@autometa/suite-tree';
import { defineSuite, fixture, override, slot, defineParameterType, defineMatcher } from '@autometa/suite-tree';
import { e } from './support';
import { root } from './suite';
import { backOffice } from './groups/back-office/node';
import { publicApi } from './groups/public-api/node';
import { refundModule } from './groups/back-office/refunds/node';

type Admin = WorldOf<typeof backOffice>;
type Public = WorldOf<typeof publicApi>;
type Module = WorldOf<typeof refundModule>;
type Root = WorldOf<typeof root>;

// ---- each group's world is its own
type _a1 = Assert<Equal<keyof Admin['app'], 'clock' | 'db' | 'refunds'>>;
type _p1 = Assert<Equal<keyof Public['app'], 'clock' | 'db' | 'catalogue'>>;
type _a2 = Assert<Equal<keyof Admin['state'] & string, 'targetEnvironment' | 'has'>>;
type _p2 = Assert<Equal<keyof Public['state'] & string, 'lastSearch' | 'has'>>;
type _a3 = Assert<Equal<keyof Admin['env'], 'API_VERSION' | 'GATEWAY_API_KEY' | 'MODE' | 'BACK_OFFICE_URL'>>;
type _p3 = Assert<Equal<keyof Public['env'], 'API_VERSION' | 'GATEWAY_API_KEY' | 'MODE' | 'PUBLIC_API_URL'>>;
// the same inherited key can be refined differently by siblings
type _m1 = Assert<Equal<Admin['env']['MODE'], 'local' | 'ci' | 'deployed'>>;
type _m2 = Assert<Equal<Public['env']['MODE'], 'ci' | 'deployed'>>;
type _g1 = Assert<Equal<Admin['env']['GATEWAY_API_KEY'], string>>;
type _g2 = Assert<Equal<Public['env']['GATEWAY_API_KEY'], string | undefined>>;

// ---- a step on one group cannot reach another's fixtures, state or env
backOffice.When('admin step', ({ app, state, env }) => {
  // @ts-expect-error  catalogue belongs to public-api
  app.catalogue;
  // @ts-expect-error  lastSearch belongs to public-api
  state.lastSearch;
  // @ts-expect-error  PUBLIC_API_URL belongs to public-api
  env.PUBLIC_API_URL;
});
publicApi.When('public step', ({ app, state, env }) => {
  // @ts-expect-error  refunds belongs to back-office
  app.refunds;
  // @ts-expect-error  targetEnvironment belongs to back-office
  state.targetEnvironment;
  // @ts-expect-error  BACK_OFFICE_URL belongs to back-office
  env.BACK_OFFICE_URL;
});
// ... and not a module's either: the group does not see the module below it
backOffice.When('group step', ({ state, ensure }) => {
  // @ts-expect-error  createJob is declared on the refunds module
  state.createJob;
  // @ts-expect-error  toBeSettled is the module's matcher
  ensure(1).toBeSettled;
});
// a sibling module of a different group is invisible to this one
const otherModule = publicApi.module('search', { state: { query: slot<string>() } });
refundModule.When('module step', ({ state }) => {
  // @ts-expect-error  query is declared on public-api/search
  state.query;
});
otherModule.When('search step', ({ state, app }) => {
  state.query = 'tea';
  // @ts-expect-error  createJob is back-office/refunds's
  state.createJob;
  // @ts-expect-error  refunds is back-office's
  app.refunds;
});

// ---- parameter types and matchers are the node's own, too
// @ts-expect-error  Unknown parameter type {jobState}: it is registered on the module, not on the group
backOffice.When('a {jobState} in the group', () => {});
publicApi.When('a {statusCode} in public', (code) => { type _c = Assert<Equal<typeof code, number>>; });   // the root's: everyone has it

// ---- the root's base does not shadow what a group adds
const shadowRoot = defineSuite({ fixtures() { return { audit: fixture(() => ({ log: [] as string[] })) }; } });
const shadowGroup = shadowRoot.group('g', { fixtures() { return { orders: () => ({ place: () => 1 }) }; } });
type SG = WorldOf<typeof shadowGroup>;
type _sg = Assert<Equal<keyof SG['app'], 'audit' | 'orders'>>;                      // the root's audit AND the group's orders
type SR = WorldOf<typeof shadowRoot>;
type _sr = Assert<Equal<keyof SR['app'], 'audit'>>;                                  // the root does not gain the group's
shadowRoot.When('root step', ({ app }) => {
  // @ts-expect-error  orders is the group's: a root step does not see it
  app.orders;
});
// declaring the same name below is an error unless it says override (the other half of "no shadowing")
// @ts-expect-error  fixture audit is inherited: replace it with override(...), returning a value assignable to the inherited one
shadowRoot.group('shadows', { fixtures() { return { audit: () => ({ log: [] as string[] }) }; } });
shadowRoot.group('overrides', { fixtures() { return { audit: override(({ app }) => app.audit) }; } });

// ---- siblings: the same name, added by two siblings, is two independent declarations
const sibA = root.group('sib-a', { state: { picked: slot<string>() }, env: () => ({ SHARED_KEY: e.string() }) });
const sibB = root.group('sib-b', { state: { picked: slot<number>() }, env: () => ({ SHARED_KEY: e.int() }) });
type _sib1 = Assert<Equal<WorldOf<typeof sibA>['state']['picked'], string>>;
type _sib2 = Assert<Equal<WorldOf<typeof sibB>['state']['picked'], number>>;
type _sib3 = Assert<Equal<WorldOf<typeof sibA>['env']['SHARED_KEY'], string>>;
type _sib4 = Assert<Equal<WorldOf<typeof sibB>['env']['SHARED_KEY'], number>>;
// a parameter type or matcher added by one sibling is not on the other
const withUnit = root.group('with-unit', {
  parameterTypes: [defineParameterType({ name: 'unit', regexp: /kg|g/, transformer: (s) => s as 'kg' | 'g' })],
  assertions: { matchers: { toBeHeavy: defineMatcher({ check: (kg: number) => ({ pass: kg > 10 }) }) } },
});
const withoutUnit = root.group('without-unit');
withUnit.When('I weigh {unit}', (unit, { ensure }) => { type _u = Assert<Equal<typeof unit, 'kg' | 'g'>>; ensure(11).toBeHeavy(); });
// @ts-expect-error  Unknown parameter type {unit}
withoutUnit.When('I weigh {unit}', () => {});
withoutUnit.When('I check', ({ ensure }) => {
  // @ts-expect-error  toBeHeavy was added by with-unit only
  ensure(11).toBeHeavy();
});
void ([] as unknown as [Root, Module]);
