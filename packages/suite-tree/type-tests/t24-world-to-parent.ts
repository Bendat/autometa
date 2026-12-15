// Q-117 probe: a helper typed by a parent's world takes a child's world. True on main; it must stay true with `ready`.
import type { WorldOf } from '@autometa/suite-tree';
import { fixture } from '@autometa/suite-tree';
import { root } from './suite';
import { backOffice } from './groups/back-office/node';
import { refundModule } from './groups/back-office/refunds/node';

function rootHelper(world: WorldOf<typeof root>): unknown { return world.app.db; }
function adminHelper(world: WorldOf<typeof backOffice>): unknown { return world.app.refunds; }

backOffice.When('a group step calls a root helper', (world) => { rootHelper(world); });
refundModule.When('a module step calls both', (world) => { rootHelper(world); adminHelper(world); });

// a child that overrides a fixture with another type, and adds an asynchronous one
const child = root.group('t24', {
  fixtures({ override }) {
    return { db: override(() => ({ query: async (sql: string) => [sql], extra: true })), later: fixture(async () => 1, { scope: 'worker' }) };
  },
});
child.When('a child with an override calls a root helper', (world) => { rootHelper(world); });
