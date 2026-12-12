// Q-117 probe: a helper typed by a parent's world takes a child's world. True on main; it must stay true with `ready`.
import type { WorldOf } from '@autometa/suite-tree';
import { fixture } from '@autometa/suite-tree';
import { root } from './suite';
import { adminApi } from './groups/admin-api/node';
import { contractRepairModule } from './groups/admin-api/contract-repair/node';

function rootHelper(world: WorldOf<typeof root>): unknown { return world.app.db; }
function adminHelper(world: WorldOf<typeof adminApi>): unknown { return world.app.contractRepair; }

adminApi.When('a group step calls a root helper', (world) => { rootHelper(world); });
contractRepairModule.When('a module step calls both', (world) => { rootHelper(world); adminHelper(world); });

// a child that overrides a fixture with another type, and adds an asynchronous one
const child = root.group('t24', {
  fixtures({ override }) {
    return { db: override(() => ({ query: async (sql: string) => [sql], extra: true })), later: fixture(async () => 1, { scope: 'worker' }) };
  },
});
child.When('a child with an override calls a root helper', (world) => { rootHelper(world); });
