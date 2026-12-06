// Slice 2 (E2, D-24, D-77): state slots. A slot is declared in the node that owns it; a step reads and writes it with
// property syntax and the type of the slot; a descendant may declare the same slot again with the same type only;
// `has` is the name of `state.has(...)`; and a worker or run world has no state.
import type { Assert, Equal } from './schema';
import { response, slot, type WorldOf } from '@autometa/suite-tree';
import type { ContractRepairJob, CreateJobResponse } from './support';
import { root } from './suite';
import { adminApi } from './groups/admin-api/node';
import { contractRepairModule } from './groups/admin-api/contract-repair/node';

// ---- a slot and a response slot carry their type; a node's spec is the merge of its ancestors' and its own
type M = typeof contractRepairModule['~spec']['state'];
type _create = Assert<Equal<M['createJob'], CreateJobResponse>>;              // response<T>(phrase)
type _job = Assert<Equal<M['terminalJob'], ContractRepairJob>>;               // slot<T>()
type _inherited = Assert<Equal<M['targetEnvironment'], string>>;              // the group's, seen from the module
type _group = Assert<Equal<keyof typeof adminApi['~spec']['state'], 'targetEnvironment'>>;
type _rootNone = Assert<Equal<keyof typeof root['~spec']['state'], never>>;

// ---- the root may declare state; every node below sees it
const withRootState = root.group('with-root-state', { state: { visitor: slot<string>() } });
const rootWithState = root.group('another', {});
type _sib = Assert<Equal<keyof typeof withRootState['~spec']['state'], 'visitor'>>;
type _sibling = Assert<Equal<keyof typeof rootWithState['~spec']['state'], never>>;   // a sibling's slot is not here (isolation)

// ---- the handles on a node: .get(), .set(value), .has(), typed by the slot
const { state } = contractRepairModule;
type _handleGet = Assert<Equal<ReturnType<typeof state.createJob.get>, CreateJobResponse>>;
type _handleHas = Assert<Equal<ReturnType<typeof state.terminalJob.has>, boolean>>;
state.targetEnvironment.set('staging');                                       // an inherited slot, through the module's handle
// @ts-expect-error  set takes the slot's type
state.terminalJob.set('done');
// @ts-expect-error  a slot nobody declared has no handle
void state.notDeclared;
// @ts-expect-error  a module does not see the slots of its siblings: this one is the root's group, not declared here
void state.visitor;

// ---- in a step: property syntax, the slot's type, and has() takes a declared name
contractRepairModule.Given('a created job is kept', async ({ state: s }) => {
  type _read = Assert<Equal<typeof s.createJob, CreateJobResponse>>;
  s.targetEnvironment = 'staging';
  s.createJob = { status: 202, data: { jobId: 'j-1' } };
  // @ts-expect-error  Type '"done"' is not assignable to type 'ContractRepairJob'
  s.terminalJob = 'done';
  // @ts-expect-error  has() takes the name of a slot of this node
  s.has('visitor');
  const known: boolean = s.has('terminalJob');
  void known;
});

// ---- redeclaring: the same type is fine, in the same node's descendants, and the slot stays one slot
const same = adminApi.module('same', { state: { targetEnvironment: slot<string>() } });
type _same = Assert<Equal<typeof same['~spec']['state']['targetEnvironment'], string>>;
const sameResponse = contractRepairModule;
void sameResponse;

// ---- redeclaring with another type is an error that says so
adminApi.module('conflict', {
  state: {
    // @ts-expect-error  state slot targetEnvironment is inherited with another type: use the same type, or pick another name
    targetEnvironment: slot<number>(),
  },
});
adminApi.module('conflict-response', {
  state: {
    // @ts-expect-error  state slot targetEnvironment is inherited with another type: a response of another type is the same mistake
    targetEnvironment: response<number>('Count'),
  },
});
// a sibling may use a name for a slot of another type (D-77: only a descendant is held to the parent's)
root.group('free-a', { state: { picked: slot<string>() } });
root.group('free-b', { state: { picked: slot<number>() } });

// ---- `has` is the name of state.has(...) and cannot be a slot
root.group('has-slot', {
  state: {
    // @ts-expect-error  state slot name "has" is reserved: state.has(...) uses it
    has: slot<boolean>(),
  },
});
root.group('has-response', {
  state: {
    // @ts-expect-error  state slot name "has" is reserved: state.has(...) uses it
    has: response<boolean>('Has'),
  },
});

// ---- a world of a wider scope than a scenario has no state (E1): a fixture of the worker scope cannot read it
const worker = root.group('worker-world', {
  state: { count: slot<number>() },
  fixtures({ fixture }) {
    return {
      // @ts-expect-error  Property 'state' does not exist: the world of a worker-scoped fixture has no state
      perWorker: fixture(({ state: s }) => s.count, { scope: 'worker' }),
    };
  },
});
type _worker = Assert<Equal<keyof typeof worker['~spec']['state'], 'count'>>;
type _stepWorld = Assert<Equal<WorldOf<typeof worker>['state']['count'], number>>;
