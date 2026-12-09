// Claim 1 (D-66 (1)): defineSuite / root.group / group.module return immutable nodes, and the declaration has every slot
// from day 1, with its final type, even where no slice implements it yet.
import type { Assert, Equal } from './schema';
import {
  defineEnv, defineMatcher, defineParameterType, defineStepPack, defineSuite, fixture, need, override, response, slot,
} from '@autometa/suite-tree';
import { defineDocStringType, defineTableType } from '@autometa/gherkin';
import { aiFacet, e, httpClient } from './support';
import { root } from './suite';
import { adminApi } from './groups/admin-api/node';
import { contractRepairModule } from './groups/admin-api/contract-repair/node';

// ---- the three kinds
type _k1 = Assert<Equal<typeof root.kind, 'root'>>;
type _k2 = Assert<Equal<typeof adminApi.kind, 'group'>>;
type _k3 = Assert<Equal<typeof contractRepairModule.kind, 'module'>>;

// ---- only the right parent can create the right child: root -> group -> module
adminApi.module('x');
root.group('x');
// @ts-expect-error  a module has no .group
contractRepairModule.group('x');
// @ts-expect-error  a group has no .group (groups hang off the root)
adminApi.group('x');
// @ts-expect-error  the root has no .module (modules hang off a group)
root.module('x');

// ---- a module declares submodules, to any depth: group -> module -> submodule -> submodule
const refundsModule = contractRepairModule.module('refunds');
type _nested = Assert<Equal<typeof refundsModule.kind, 'module'>>;
const partialModule = refundsModule.module('partial');
type _nestedDeeper = Assert<Equal<typeof partialModule.kind, 'module'>>;
partialModule.module('line-items');
// @ts-expect-error  a step's world has no .module: only a node declares modules
contractRepairModule.Given('a step that tries to declare a module', ({ module }) => { void module; });

// ---- immutable: nothing on a node can be reassigned, and there is no method that mutates one afterwards
// @ts-expect-error  readonly
adminApi.name = 'other';
// @ts-expect-error  readonly
adminApi.kind = 'module';
// @ts-expect-error  there is no adminApi.use(...) after the fact (E8: packs are attached in the definition)
adminApi.use([]);
// @ts-expect-error  nor adminApi.state({...}) (E2: state is declared in the definition)
adminApi.state({});
// @ts-expect-error  nor adminApi.fixtures
adminApi.fixtures;

// ---- every slot, with its final type, in one declaration (a sink: nothing here is used by a step)
const sinkEnv = defineEnv({ SINK_URL: e.url().default('http://localhost:1'), SINK_TOKEN: e.string().secret().optional() });
const sinkSize = defineParameterType({ name: 'sinkSize', regexp: /S|M|L/, transformer: (s) => s as 'S' | 'M' | 'L' });
const sinkLine = defineTableType({ name: 'sinkLine', row: (cells) => ({ item: cells[0] ?? '' }) });
const sinkNote = defineDocStringType({ name: 'sinkNote', transformer: (text) => text.trim() });
const sinkMatcher = defineMatcher({ check: (actual: number, min: number) => ({ pass: actual >= min }) });
const sinkPack = defineStepPack('sink-steps', { requires: { parameterTypes: [sinkSize], world: need<{ log: (m: string) => void }>() } }, ({ Given }) => {
  Given('a sink of size {sinkSize}', (size, { log }) => { log(size); });
});
const sink = defineSuite({
  env: sinkEnv,                                                      // T7
  state: { sunk: slot<number>(), reply: response<string>('Sink Reply') },   // E2
  parameterTypes: [sinkSize],                                        // D-27
  tableTypes: [sinkLine],                                            // D-41
  docStringTypes: [sinkNote],
  assertions: { matchers: { toBeAtLeast: sinkMatcher }, facets: { ai: aiFacet }, mode: 'soft' },   // assertions.md AS2, AS8
  requires: 'sinkReady',                                             // D-31: a named set from config
  fixtures() {                                                       // E3, D-30, D-69
    return {
      http: httpClient(),
      clock: fixture(({ env }) => ({ at: env.SINK_URL }), { scope: 'run' }),
    };
  },
  use: [],                                                           // E8, filled in t07
});
const sinkGroup = sink.group('sink-group', {
  env: (parent) => ({ SINK_URL: parent.SINK_URL.required(), EXTRA: e.int().default(1) }),
  requires: ['EXTRA', 'SINK_URL'],                                   // D-31: keys of this node's env that must be present
  use: [sinkPack],
  fixtures() { return { http: override(({ http, env }) => http.with({ baseUrl: env.SINK_URL })) }; },
});
sinkGroup.module('sink-module', { state: { more: slot<boolean>() } });

// ---- a node that declares nothing is fine, and keeps everything it inherits
defineSuite();
defineSuite({});
const bare = root.group('bare');
type _bare = Assert<Equal<typeof bare['~spec']['env'], typeof root['~spec']['env']>>;
type _bareApp = Assert<Equal<keyof typeof bare['~spec']['app'], keyof typeof root['~spec']['app']>>;

// ---- `requires` as an array can only name keys of the node's own merged env (D-31)
root.group('needs', {
  env: () => ({ NEED_ME: e.string() }),
  requires: ['NEED_ME', 'MODE'],
});
root.group('needs-typo', {
  env: () => ({ NEED_ME: e.string() }),
  // @ts-expect-error  'NEED_MEE' is not a key of this node's env
  requires: ['NEED_MEE'],
});
