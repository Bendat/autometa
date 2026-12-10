// Claim 19: a fixture factory's `state` holds the slots the node declares itself, as well as the ones it inherits (E1, E2).
// The slots are a plain object of `slot<T>()` calls, so TypeScript knows them before it types the `fixtures` method.
import type { Assert, Equal } from './schema';
import { defineEnv, defineSuite, fixture, response, slot } from '@autometa/suite-tree';
import type { CreateJobResponse } from './support';
import { Clock, e } from './support';

// ---- the root: its own slots are on `state` in its own fixtures, in the method form and as an arrow property
const ownRoot = defineSuite({
  state: { n: slot<number>(), label: slot<string>(), created: response<CreateJobResponse>('Created') },
  fixtures({ fixture }) {
    return {
      counter: fixture(({ state }) => {
        type _n = Assert<Equal<typeof state.n, number>>;
        type _label = Assert<Equal<typeof state.label, string>>;
        type _response = Assert<Equal<typeof state.created, CreateJobResponse>>;
        state.n = 1;
        // @ts-expect-error  Type 'string' is not assignable to type 'number'
        state.n = 'one';
        // @ts-expect-error  no slot of this name is declared
        void state.missing;
        // @ts-expect-error  has() takes the name of a slot
        state.has('missing');
        return state.has('n');
      }, { scope: 'scenario' }),
    };
  },
});
type _rootStep = Assert<Equal<typeof ownRoot['~spec']['app']['counter']['out'], boolean>>;

const arrowRoot = defineSuite({
  state: { n: slot<number>() },
  fixtures: ({ fixture }) => ({
    counter: fixture(({ state }) => {
      type _n = Assert<Equal<typeof state.n, number>>;
      return state.n;
    }, { scope: 'scenario' }),
  }),
});
type _arrow = Assert<Equal<typeof arrowRoot['~spec']['app']['counter']['out'], number>>;

// ---- the plain form of a fixture, a function with no `fixture(...)` around it, is typed the same
const plainRoot = defineSuite({
  state: { n: slot<number>() },
  fixtures() {
    return { doubled: ({ state }) => { type _n = Assert<Equal<typeof state.n, number>>; return state.n * 2; } };
  },
});
type _plain = Assert<Equal<typeof plainRoot['~spec']['app']['doubled']['out'], number>>;

// ---- a group and a module: its own slots and the slots it inherits, in every layer of `layers(...)`
const parent = defineSuite({ state: { inherited: slot<string>() } });
const group = parent.group('with-state', {
  state: { own: slot<number>() },
  fixtures({ fixture, layers }) {
    return layers(
      {
        first: fixture(({ state }) => {
          type _own = Assert<Equal<typeof state.own, number>>;
          type _inherited = Assert<Equal<typeof state.inherited, string>>;
          return state.own;
        }, { scope: 'scenario' }),
      },
      {
        second: fixture(({ state, app }) => {
          type _own = Assert<Equal<typeof state.own, number>>;
          type _first = Assert<Equal<typeof app.first, number>>;
          return `${state.inherited}${state.own}`;
        }, { scope: 'scenario' }),
      },
    );
  },
});
type _group = Assert<Equal<typeof group['~spec']['app']['second']['out'], string>>;

const module = group.module('with-more', {
  state: { deeper: slot<boolean>() },
  fixtures({ fixture, override }) {
    return {
      third: fixture(({ state }) => {
        type _deeper = Assert<Equal<typeof state.deeper, boolean>>;
        type _own = Assert<Equal<typeof state.own, number>>;
        type _inherited = Assert<Equal<typeof state.inherited, string>>;
        return state.deeper;
      }, { scope: 'scenario' }),
      // an override reads the node's own slot too
      first: override(({ state }) => state.own + Number(state.deeper)),
    };
  },
});
type _module = Assert<Equal<typeof module['~spec']['app']['third']['out'], boolean>>;

// ---- a node with its own env: the second signature of a node, with state next to env
const withEnv = parent.group('with-env', {
  env: () => ({}),
  state: { own: slot<number>() },
  fixtures({ fixture }) {
    return { fromState: fixture(({ state }) => state.own, { scope: 'scenario' }) };
  },
});
type _env = Assert<Equal<typeof withEnv['~spec']['app']['fromState']['out'], number>>;

// ---- a slot a descendant declares is not on an ancestor's factory, and a narrower scope still has no state
parent.group('sibling', {
  fixtures({ fixture }) {
    return {
      // @ts-expect-error  Property 'own' does not exist: this node declares no such slot
      none: fixture(({ state }) => state.own, { scope: 'scenario' }),
    };
  },
});
defineSuite({
  state: { n: slot<number>() },
  fixtures({ fixture }) {
    return {
      // @ts-expect-error  Property 'state' does not exist: the world of a worker-scoped fixture has no state
      perWorker: fixture(({ state }) => state.n, { scope: 'worker' }),
      clock: fixture(() => new Clock(), { scope: 'run' }),
    };
  },
});

// ---- a conflicting slot is still reported where it is declared
parent.group('conflict', {
  state: {
    // @ts-expect-error  state slot inherited is inherited with another type: use the same type, or pick another name
    inherited: slot<number>(),
  },
  fixtures({ fixture }) {
    return { x: fixture(({ state }) => state.inherited, { scope: 'scenario' }) };
  },
});

// ---- a node with no state of its own keeps typing its module-level `fixture(...)` calls from its env and what it inherits
// (a stand-in `never` for the absent state must not turn the factory's world into the bare `Spec`)
const noState = defineSuite({
  env: defineEnv({ MODE: e.string().default('local') }),
  fixtures() {
    return {
      mode: fixture(({ env }) => env.MODE, { scope: 'worker' }),
      count: ({ env }) => env.MODE.length,
    };
  },
});
type _noState = Assert<Equal<typeof noState['~spec']['app']['mode']['out'], string>>;
type _noStateCount = Assert<Equal<typeof noState['~spec']['app']['count']['out'], number>>;
