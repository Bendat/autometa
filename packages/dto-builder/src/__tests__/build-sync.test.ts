import { describe, expect, expectTypeOf, it } from "vitest";
import { DtoBuilder } from "../index";

interface User {
  id: number;
  name: string;
  tags: string[];
  profile?: { nickname: string };
}

describe("buildSync", () => {
  const factory = DtoBuilder.forInterface<User>({
    defaults: { id: () => 1, name: "anonymous", tags: () => [] },
  });

  it("returns the built value synchronously", () => {
    const user = factory.create().name("Alice").tags(["a"]).buildSync();
    expectTypeOf(user).toEqualTypeOf<User>();
    expect(user).toEqual({ id: 1, name: "Alice", tags: ["a"] });
  });

  it("produces the same result as build()", async () => {
    const builder = factory.create().name("Bob").append("tags", "x");
    expect(builder.buildSync()).toEqual(await builder.build());
  });

  it("runs synchronous validators and surfaces their errors", () => {
    const validated = DtoBuilder.forInterface<User>({
      defaults: { id: () => 1, name: "ok", tags: () => [] },
      validator: (value) => {
        if (value.id < 0) {
          throw new Error("id must be positive");
        }
      },
    });
    expect(validated.create().buildSync().id).toBe(1);
    expect(() => validated.create().id(-1).buildSync()).toThrow("id must be positive");
  });

  it("honours skipValidation", () => {
    const validated = DtoBuilder.forInterface<User>({
      validator: () => {
        throw new Error("always invalid");
      },
    });
    expect(() => validated.create().buildSync()).toThrow("always invalid");
    expect(() => validated.create().buildSync({ skipValidation: true })).not.toThrow();
  });

  it("throws a clear error for an async validator function", async () => {
    const asyncValidated = DtoBuilder.forInterface<User>({
      validator: async () => undefined,
    });
    expect(() => asyncValidated.create().buildSync()).toThrow(/validator returned a promise/);
    expect(() => asyncValidated.create().buildSync({ skipValidation: true })).not.toThrow();
  });

  it("throws a clear error when a validator returns a promise", async () => {
    const promiseValidated = DtoBuilder.forInterface<User>({
      validator: () => Promise.reject(new Error("late failure")),
    });
    expect(() => promiseValidated.create().buildSync()).toThrow(
      /validator returned a promise/
    );
    // the discarded rejection must not surface as an unhandled rejection
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("detects async validators composed through extend()", () => {
    const extended = factory.extend({
      validator: () => Promise.resolve(),
    });
    expect(() => extended.create().buildSync()).toThrow(/validator returned a promise/);
    // base factory is unaffected
    expect(() => factory.create().buildSync()).not.toThrow();
  });

  it("throws a clear error when a default factory returns a promise", async () => {
    const asyncDefault = DtoBuilder.forInterface<User>({
      defaults: {
        name: (() => Promise.resolve("late")) as unknown as () => string,
      },
    });
    expect(() => asyncDefault.create().buildSync()).toThrow(
      /default factory for "name" returned a promise/
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("is available on class builders and fromRaw builders", () => {
    class Account {
      id = 0;
      flags: string[] = [];
    }
    const accounts = DtoBuilder.forClass(Account);
    const account = accounts.create().flags(["a"]).buildSync();
    expect(account).toBeInstanceOf(Account);
    expect(account.flags).toEqual(["a"]);
    expect(factory.fromRaw({ name: "raw" }).buildSync().name).toBe("raw");
  });

  it("supports nested builder callbacks", () => {
    const user = factory
      .create()
      .profile((profile) => profile.nickname("Al"))
      .buildSync();
    expect(user.profile).toEqual({ nickname: "Al" });
  });

  it("defaultSync mirrors default()", async () => {
    expect(factory.defaultSync()).toEqual(await factory.default());
    expect(() =>
      DtoBuilder.forInterface<User>({ validator: () => Promise.resolve() }).defaultSync()
    ).toThrow(/validator returned a promise/);
  });

  it("build() still returns a promise for async validators", async () => {
    const asyncValidated = DtoBuilder.forInterface<User>({
      validator: async () => undefined,
    });
    const result = asyncValidated.create().build();
    expect(result).toBeInstanceOf(Promise);
    await expect(result).resolves.toBeDefined();
  });
});

describe("fluent methods keep the concrete builder type", () => {
  const base = DtoBuilder.forInterface<User>({
    defaults: { id: () => 1, name: "anonymous", tags: () => [] },
  });
  const extended = base.extend({
    methods: {
      asAdmin() {
        return this.append("tags", "admin");
      },
      withName(name: string) {
        return this.name(name);
      },
    },
  });

  it("chains extension methods after assign/set/append/merge/update/attach without casts", () => {
    const user = extended
      .create()
      .assign("id", 5)
      .asAdmin()
      .set("name", "x")
      .withName("Ada")
      .append("tags", "t")
      .update("id", (id) => (id ?? 0) + 1)
      .attach("profile", "nickname", "ad")
      .derive()
      .asAdmin()
      .buildSync();
    expect(user.id).toBe(6);
    expect(user.name).toBe("Ada");
    expect(user.tags).toEqual(["admin", "t", "admin"]);
    expect(user.profile).toEqual({ nickname: "ad" });
  });

  it("keeps extension methods after fluent property setters", () => {
    const user = extended.create().name("Zed").asAdmin().id(2).withName("Yan").buildSync();
    expect(user).toMatchObject({ id: 2, name: "Yan", tags: ["admin"] });
  });

  it("keeps methods from earlier extend() calls", () => {
    const more = extended.extend({
      methods: {
        asSuper() {
          return this.asAdmin().append("tags", "super");
        },
      },
    });
    expect(more.create().assign("id", 3).asSuper().asAdmin().buildSync().tags).toEqual([
      "admin",
      "super",
      "admin",
    ]);
  });
});
