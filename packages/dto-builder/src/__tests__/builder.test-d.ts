import { DtoBuilder } from "../index";

type Assert<T extends true> = T;
type Equal<A, B> = (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2
  ? true
  : false;

interface User {
  id: number;
  name: string;
  tags: string[];
}

const base = DtoBuilder.forInterface<User>();
const extended = base.extend({
  methods: {
    asAdmin() {
      return this.append("tags", "admin");
    },
  },
});

// buildSync returns T, build returns MaybePromise<T>
const builder = extended.create();
export type _buildSyncIsT = Assert<Equal<ReturnType<typeof builder.buildSync>, User>>;
export type _defaultSyncIsT = Assert<Equal<ReturnType<typeof base.defaultSync>, User>>;
export type _buildIsMaybePromise = Assert<
  Equal<ReturnType<typeof builder.build>, User | Promise<User>>
>;

// Fluent methods return the concrete builder (extension methods are retained)
const assigned = builder.assign("id", 1);
const setByProp = builder.name("x");
const appended = builder.append("tags", "x");
const derived = builder.derive();
export type _assignKeepsMethods = Assert<Equal<typeof assigned, typeof builder>>;
export type _propertySetterKeepsMethods = Assert<Equal<typeof setByProp, typeof builder>>;
export type _appendKeepsMethods = Assert<Equal<typeof appended, typeof builder>>;
export type _deriveKeepsMethods = Assert<Equal<typeof derived, typeof builder>>;

// The chain can go back and forth between fluent and extension methods
export const chained: User = builder.assign("id", 1).asAdmin().name("x").asAdmin().buildSync();

// Plain builders still reject unknown members
// @ts-expect-error not a property of User
export const unknownProp = base.create().nope;
