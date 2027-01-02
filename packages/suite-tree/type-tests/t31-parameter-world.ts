// A parameter type's transformer may take the world after the captured text. The first argument stays a string; the world
// is `any` unless annotated, because a type is declared before the node that registers it and a RegExp's type does not
// say how many capture groups it has.
import type { Assert, Equal } from './schema';
import { defineParameterType, defineSuite, slot, type WorldOf } from '@autometa/suite-tree';

const base = defineSuite({ state: { orders: slot<Map<string, number>>() } });

const textOnly = defineParameterType({ name: 'text_only', regexp: /\d+/, transformer: (text) => { type _ = Assert<Equal<typeof text, string>>; return Number(text); } });
const groups = defineParameterType({ name: 'groups', regexp: /(\d+)h(\d+)/, transformer: (hours: string, minutes: string) => Number(hours) + minutes.length });
const builtin = defineParameterType({ name: 'builtin', regexp: /\d+/, transformer: Number });
const unannotated = defineParameterType({ name: 'unannotated', regexp: /\w+/, transformer: (text, world) => { type _ = Assert<Equal<typeof text, string>>; return String(world.scenario.name) + text; } });
const order = defineParameterType({
  name: 'order',
  regexp: /\w+/,
  transformer: (nickname, world: WorldOf<typeof base>) => {
    // @ts-expect-error the annotated world has the node's slots and no others
    world.state.invoices;
    return world.state.orders.get(nickname);
  },
});
const later = defineParameterType({ name: 'later', regexp: /\w+/, transformer: async (text, world: WorldOf<typeof base>) => world.state.orders.size + text.length });

const shop = base.group('shop', { parameterTypes: [textOnly, groups, builtin, unannotated, order, later] });
shop.Then('{order} is {later} of {text_only}', (value, count, n) => {
  type _ = [Assert<Equal<typeof value, number | undefined>>, Assert<Equal<typeof count, number>>, Assert<Equal<typeof n, number>>];
});
