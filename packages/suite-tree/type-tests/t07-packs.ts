// Claim 7: step packs (E8). `use: [pack]` on a node. A pack declares what it needs; attaching it to a node that cannot
// provide that is a compile error whose text names the missing piece.
import type { Assert, Equal } from './schema';
import { defineStepPack, need } from '@autometa/suite-tree';
import { root, statusCode } from './suite';
import { adminApi } from './groups/admin-api/node';
import { publicApi } from './groups/public-api/node';
import { contractRepairModule } from './groups/admin-api/contract-repair/node';
import type { Clock, HttpClient } from './support';

// ---- a distributed pack: it needs an `http` fixture and the `statusCode` parameter type
export const httpStatusPack = defineStepPack(
  'http-status',
  { requires: { parameterTypes: [statusCode], world: need<{ http: HttpClient }>() } },
  ({ Then, When }) => {
    When('I get {string}', async (path, { http }) => {
      type _path = Assert<Equal<typeof path, string>>;
      type _http = Assert<Equal<typeof http, HttpClient>>;
      await http.get(path);
    });
    Then('the status is {statusCode}', (code, world) => {
      type _code = Assert<Equal<typeof code, number>>;
      world.log(`expected ${code}`);
    });
    // @ts-expect-error  the pack asked for `http` only: nothing else of the host's world is visible to it
    When('I look for the catalogue', ({ catalogue }) => void catalogue);
    // @ts-expect-error  the pack did not ask for {jobState}
    When('a {jobState} job', () => {});
  },
);

// ---- attached where the need is met: the root has `http` and `statusCode`; every descendant inherits both
const okRoot = root.group('with-pack-1', { use: [httpStatusPack] });
okRoot.module('inherits-it', { use: [httpStatusPack] });
adminApi.module('also-fine', { use: [httpStatusPack] });
publicApi.module('also-fine-too', { use: [httpStatusPack] });
contractRepairModule.When('the pack is a package, not a node: steps registered by the pack are not on the node', () => {});

// ---- attached where the need is not met: a suite whose root has no `http`
import { defineSuite } from '@autometa/suite-tree';
const bare = defineSuite({});
// @ts-expect-error  step pack http-status needs http, which this node does not provide
bare.group('no-http', { use: [httpStatusPack] });

// ---- a pack with several needs lists all that are missing
export const bigPack = defineStepPack(
  'big',
  { requires: { parameterTypes: [statusCode], world: need<{ http: HttpClient; app: { clock: Clock } }>() } },
  () => {},
);
// @ts-expect-error  step pack big needs app.clock | http | statusCode, which this node does not provide
bare.group('missing-all', { use: [bigPack] });

// ---- an anchored pack: written inside one suite, typed by a node of it. It needs whatever the anchor provides.
export const adminPack = defineStepPack(adminApi, 'admin-extras', ({ When, Then }) => {
  When('the admin client is configured', ({ app, env, state }) => {
    type _env = Assert<Equal<typeof env.ADMIN_API_URL, string>>;
    type _s = Assert<Equal<typeof state.targetEnvironment, string>>;
    void app.contractRepair;
  });
  Then('the status is {statusCode}', () => {});
});
adminApi.module('descendant-of-anchor', { use: [adminPack] });
// @ts-expect-error  the anchor's group is admin-api: its sibling does not provide contractRepair or ADMIN_API_URL
publicApi.module('sibling', { use: [adminPack] });
// @ts-expect-error  the root does not provide contractRepair either
root.group('ancestor-of-anchor', { use: [adminPack] });

// ---- packs are data on the node: the node's declaration lists them (claim 10)
const withPack = root.group('listed', { use: [httpStatusPack] });
type _listed = Assert<Equal<typeof withPack.decl.own.packs[number], 'http-status'>>;
