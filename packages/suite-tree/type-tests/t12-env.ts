// Claim 12 (slice 4, D-31, D-78): env. The real `e` builders give each key its parsed type; `optional` and `secret` are in the
// type and `required` and `default` are not (D-78); a child refines an inherited key only through the parent's handle; a
// schema value and an inline function give the same type; `requires` names keys of the node's own env; and `EnvOf` reads the
// values a step sees. Ported from the design's prototype claims (t02, t05) against the real builders.
import type { Assert, Equal } from './schema';
import { defineEnv, defineSuite, type EnvOf, type WorldOf } from '@autometa/suite-tree';
import { e } from '@autometa/env';

// ---- each builder gives its parsed type; optional adds undefined, secret changes nothing a step sees
const rootEnv = defineEnv({
  CAFE_URL: e.url().default('https://cafe.example'),
  DRAWER: e.int().default(3),
  OPEN: e.bool().default(true),
  MODE: e.enum(['local', 'ci', 'deployed']).default('local'),
  OPENING: e.duration().default('30s'),
  TAGS: e.list(e.string()).default([]),
  TILL_TOKEN: e.string().secret().optional(),
  GATEWAY_KEY: e.string().optional(),
  SETTINGS: e.json<{ readonly tip: number }>(),
});
type R = EnvOf<typeof rootEnv>;
type _a1 = Assert<Equal<R['CAFE_URL'], string>>;
type _a2 = Assert<Equal<R['DRAWER'], number>>;
type _a3 = Assert<Equal<R['OPEN'], boolean>>;
type _a4 = Assert<Equal<R['MODE'], 'local' | 'ci' | 'deployed'>>;
type _a5 = Assert<Equal<R['OPENING'], number>>;
type _a6 = Assert<Equal<R['TAGS'], readonly string[]>>;
type _a7 = Assert<Equal<R['TILL_TOKEN'], string | undefined>>;
type _a8 = Assert<Equal<R['SETTINGS'], { readonly tip: number }>>;

// ---- a resolved value is frozen, so a list is readonly and a json object has readonly fields, deep (a push or an assignment is a compile error)
const shape = defineEnv({
  LST: e.list(e.string()).default([]),
  CFG: e.json<{ name: string; items: string[]; nested: { ids: number[] } }>(),
});
type S = EnvOf<typeof shape>;
type _a9 = Assert<Equal<S['CFG'], { readonly name: string; readonly items: readonly string[]; readonly nested: { readonly ids: readonly number[] } }>>;
declare const frozen: S;
// @ts-expect-error  a list value is readonly: push does not exist
frozen.LST.push('x');
// @ts-expect-error  a json value is readonly all the way down
frozen.CFG.items.push('x');
// @ts-expect-error  a json field is readonly
frozen.CFG.name = 'other';

const root = defineSuite({ env: rootEnv });

// ---- a group refines through the parent: required, default, narrow, secret; a new key is added
const till = root.group('till', {
  env: (parent) => ({
    GATEWAY_KEY: parent.GATEWAY_KEY.required(),
    MODE: parent.MODE.narrow((mode): mode is 'ci' | 'deployed' => mode !== 'local'),
    OPENING: parent.OPENING.default('1m'),
    DRAWER_LABEL: e.string().default('A'),
  }),
});
type T = WorldOf<typeof till>['env'];
type _b1 = Assert<Equal<T['GATEWAY_KEY'], string>>;                 // optional at the root, required here
type _b2 = Assert<Equal<T['MODE'], 'ci' | 'deployed'>>;
type _b3 = Assert<Equal<T['DRAWER_LABEL'], string>>;
type _b4 = Assert<Equal<T['TILL_TOKEN'], string | undefined>>;      // inherited, untouched
type _b5 = Assert<Equal<WorldOf<typeof root>['env']['GATEWAY_KEY'], string | undefined>>;   // the root is unchanged

// ---- a schema extended from the parent's gives the same type as the inline function
const tillEnv = rootEnv.extend((parent) => ({ GATEWAY_KEY: parent.GATEWAY_KEY.required(), DRAWER_LABEL: e.string().default('A') }));
const viaSchema = root.group('via-schema', { env: tillEnv });
type _c1 = Assert<Equal<WorldOf<typeof viaSchema>['env']['GATEWAY_KEY'], string>>;
type _c2 = Assert<Equal<keyof WorldOf<typeof viaSchema>['env'], keyof R | 'DRAWER_LABEL'>>;

// ---- the errors: redefining, widening, a schema that was not extended from the parent's
root.group('redefine', {
  // @ts-expect-error  env key DRAWER is inherited: refine it with parent.DRAWER.required(), .default(), .narrow() or .secret()
  env: () => ({ DRAWER: e.string() }),
});
root.group('widen', {
  // @ts-expect-error  a refinement has no optional(): a required key cannot become optional
  env: (parent) => ({ DRAWER: parent.DRAWER.optional() }),
});
// @ts-expect-error  a schema made with defineEnv is not extended from the root's
root.group('foreign', { env: defineEnv({ ELSEWHERE: e.string() }) });

// ---- `requires`: a name, or keys of this node's own env
root.group('named', { requires: 'ready' });
root.group('keyed', { env: () => ({ EXTRA: e.string().optional() }), requires: ['EXTRA', 'CAFE_URL'] });
root.group('typo', {
  env: () => ({ EXTRA: e.string().optional() }),
  // @ts-expect-error  'EXTRAA' is not a key of this node's env
  requires: ['EXTRAA'],
});

// ---- a step and a hook read the node's own env
till.Given('a look', ({ env }) => {
  type _d1 = Assert<Equal<typeof env.GATEWAY_KEY, string>>;
  // @ts-expect-error  a sibling's keys are not here
  env.NOT_THERE;
});
till.BeforeRun(({ env }) => { type _d2 = Assert<Equal<typeof env.OPENING, number>>; });
