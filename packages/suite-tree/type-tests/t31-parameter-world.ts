// A parameter type's `resolve` takes what the transformer returned and the world. The transformer takes the captured text
// only. The world is `any` unless annotated, because a type is declared before the node that registers it.
import type { Assert, Equal } from './schema';
import { defineParameterType, defineSuite, slot, type WorldOf } from '@autometa/suite-tree';

const base = defineSuite({ state: { orders: slot<Map<string, number>>() } });

const textOnly = defineParameterType({ name: 'text_only', regexp: /\d+/, transformer: (text) => { type _ = Assert<Equal<typeof text, string>>; return Number(text); } });
const groups = defineParameterType({ name: 'groups', regexp: /(\d+)h(\d+)/, transformer: (hours, minutes) => { type _ = Assert<Equal<typeof minutes, string>>; return Number(hours) + String(minutes).length; } });
const builtin = defineParameterType({ name: 'builtin', regexp: /\d+/, transformer: Number });
const unannotated = defineParameterType({
  name: 'unannotated',
  regexp: /\w+/,
  transformer: (text) => text.length,
  resolve: (value, world) => { type _ = Assert<Equal<typeof value, number>>; return String(world.scenario.name) + value; },
});
const order = defineParameterType({
  name: 'order',
  regexp: /\w+/,
  transformer: (nickname) => nickname,
  resolve: (nickname, world: WorldOf<typeof base>) => {
    type _ = Assert<Equal<typeof nickname, string>>;
    // @ts-expect-error the annotated world has the node's slots and no others
    world.state.invoices;
    return world.state.orders.get(nickname);
  },
});
const later = defineParameterType({
  name: 'later',
  regexp: /\w+/,
  transformer: async (text) => text.length,
  resolve: async (length, world: WorldOf<typeof base>) => { type _ = Assert<Equal<typeof length, number>>; return world.state.orders.size + length; },
});
// @ts-expect-error the transformer is given the captured text only
defineParameterType({ name: 'world_in_transformer', regexp: /\w+/, transformer: (text: string, world: WorldOf<typeof base>) => world.state.orders.get(text) });
// @ts-expect-error resolve takes what the transformer returns
defineParameterType({ name: 'wrong_value', regexp: /\d+/, transformer: Number, resolve: (value: string) => value });

const shop = base.group('shop', { parameterTypes: [textOnly, groups, builtin, unannotated, order, later] });
shop.Then('{order} is {later} of {text_only} and {unannotated}', (value, count, n, label) => {
  type _ = [Assert<Equal<typeof value, number | undefined>>, Assert<Equal<typeof count, number>>, Assert<Equal<typeof n, number>>, Assert<Equal<typeof label, string>>];
});
