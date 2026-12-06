// Claim 8: binding by import (E6). A step file imports its node, here through the real `#groups/*` alias (package.json
// `imports`), and registers through that node's Given/When/Then. There is no registry, no string tag, no `bind()` call.
// The step files themselves are groups/**/steps.ts: they are part of the compiled set, so they are checked by `tsc -p .`.
import type { Assert, Equal } from './schema';
import type { WorldOf } from '@autometa/suite-tree';

// the alias resolves to the node file (package.json: "#groups/*": "./groups/*/node.ts")
import * as adminNode from '#groups/admin-api';
import * as moduleNode from '#groups/admin-api/contract-repair';
import * as publicNode from '#groups/public-api';
import { adminApi } from './groups/admin-api/node';
import { contractRepairModule } from './groups/admin-api/contract-repair/node';
import { publicApi } from './groups/public-api/node';

// what the alias exports is the node's own register functions: same types as the node's
type _a = Assert<Equal<typeof adminNode.When, typeof adminApi.When>>;
type _m = Assert<Equal<typeof moduleNode.When, typeof contractRepairModule.When>>;
type _p = Assert<Equal<typeof publicNode.When, typeof publicApi.When>>;
type _s = Assert<Equal<typeof moduleNode.state, typeof contractRepairModule.state>>;

// a step file for a node gets that node's world: it differs per node
type AdminW = WorldOf<typeof adminApi>;
type ModuleW = WorldOf<typeof contractRepairModule>;
type PublicW = WorldOf<typeof publicApi>;
type _aw = Assert<Equal<keyof AdminW['app'], 'clock' | 'db' | 'contractRepair'>>;
type _pw = Assert<Equal<keyof PublicW['app'], 'clock' | 'db' | 'catalogue'>>;
type _mw = Assert<Equal<keyof ModuleW['state'] & ('createJob' | 'terminalJob' | 'targetEnvironment'), 'createJob' | 'terminalJob' | 'targetEnvironment'>>;

// the group's world does not hold the module's state: a group-level step file cannot see it
type _no = Assert<Equal<'createJob' extends keyof AdminW['state'] ? true : false, false>>;

// the alias exports only what the node file chose to re-export: a step file cannot reach a hook the node file left out
// @ts-expect-error  contract-repair/node.ts re-exports Given/When/Then/Before/After/current/state, not BeforeAll
moduleNode.BeforeAll;

// a step file for a module that registers a step with a parameter type from another module is an error
// (the full text is in errors/: Unknown parameter type {jobState})
// @ts-expect-error  {jobState} belongs to the contract-repair module, not to the public-api group
publicNode.When('a {jobState} job', () => {});
