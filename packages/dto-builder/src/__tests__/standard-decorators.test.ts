import { describe, expect, it } from "vitest";
import { DiagnosticError, isDiagnosticError } from "@autometa/errors";
import { DefaultValueDecorators, DTO, DtoBuilder, DtoDecoratorError, Property } from "../index";

/**
 * These classes use real decorator syntax. With `experimentalDecorators` off
 * (the default for this package) the compiler emits standard TC39 decorators,
 * which call each decorator as `(undefined, context)`.
 */
describe("standard decorators", () => {
  describe("@DTO.value", () => {
    it("supplies a static default", async () => {
      class Profile {
        @DTO.value("anonymous")
        name = "";
        @DTO.value(false)
        active = true;
      }

      const dto = await DtoBuilder.forClass(Profile).default();

      expect(dto).toBeInstanceOf(Profile);
      expect(dto.name).toBe("anonymous");
      expect(dto.active).toBe(false);
    });

    it("clones object defaults so builds never share state", async () => {
      class Settings {
        @DTO.value({ theme: "light", tags: ["a"] })
        preferences = { theme: "", tags: [] as string[] };
      }

      const factory = DtoBuilder.forClass(Settings);
      const first = await factory.default();
      first.preferences.tags.push("mutated");
      const second = await factory.default();

      expect(second.preferences).toEqual({ theme: "light", tags: ["a"] });
    });
  });

  describe("@DTO.factory", () => {
    it("calls the factory for every build", async () => {
      let counter = 0;
      class Ticket {
        @DTO.factory(() => ++counter)
        id = 0;
        @DTO.factory(() => [])
        labels: string[] = [];
      }

      const factory = DtoBuilder.forClass(Ticket);
      const first = await factory.default();
      const second = await factory.default();

      expect(first.id).toBe(1);
      expect(second.id).toBe(2);
      expect(first.labels).not.toBe(second.labels);
    });
  });

  describe("@DTO.dto", () => {
    it("builds a nested decorated instance", async () => {
      class Address {
        @DTO.value("Main St")
        street = "";
        @DTO.value("Springfield")
        city = "";
      }
      class Customer {
        @DTO.dto(Address)
        address = new Address();
      }

      const dto = await DtoBuilder.forClass(Customer).default();

      expect(dto.address).toBeInstanceOf(Address);
      expect(dto.address.street).toBe("Main St");
      expect(dto.address.city).toBe("Springfield");
    });

    it("lets a builder edit the nested defaults", async () => {
      class Address {
        @DTO.value("Main St")
        street = "";
      }
      class Customer {
        @DTO.dto(Address)
        address = new Address();
      }

      const dto = await DtoBuilder.forClass(Customer)
        .create()
        .address((address) => address.street("High St"))
        .build();

      expect(dto.address.street).toBe("High St");
    });
  });

  describe("@DTO.date", () => {
    it("defaults to the current time", async () => {
      class Event {
        @DTO.date()
        at?: Date;
      }

      const before = Date.now();
      const dto = await DtoBuilder.forClass(Event).default();

      expect(dto.at).toBeInstanceOf(Date);
      expect(dto.at?.getTime() ?? 0).toBeGreaterThanOrEqual(before);
    });

    it("accepts a numeric timestamp", async () => {
      class Event {
        @DTO.date(1609459200000)
        at?: Date;
      }

      const dto = await DtoBuilder.forClass(Event).default();
      expect(dto.at?.getTime()).toBe(1609459200000);
    });

    it("accepts an ISO string", async () => {
      class Event {
        @DTO.date("2024-01-01T00:00:00.000Z")
        at?: Date;
      }

      const dto = await DtoBuilder.forClass(Event).default();
      expect(dto.at?.toISOString()).toBe("2024-01-01T00:00:00.000Z");
    });
  });

  describe("@Property", () => {
    it("treats a plain argument as a value and a function as a factory", async () => {
      class Account {
        @Property("guest")
        role = "";
        @Property(() => ["a", "b"])
        scopes: string[] = [];
      }

      const dto = await DtoBuilder.forClass(Account).default();

      expect(dto.role).toBe("guest");
      expect(dto.scopes).toEqual(["a", "b"]);
    });
  });

  describe("DefaultValueDecorators", () => {
    it("is the same suite behind the DTO shorthand", async () => {
      class Thing {
        @DefaultValueDecorators.value(7)
        count = 0;
      }

      expect((await DtoBuilder.forClass(Thing).default()).count).toBe(7);
    });
  });

  describe("inheritance", () => {
    class Base {
      @DTO.date("2020-01-01T00:00:00.000Z")
      createdAt?: Date;
      @DTO.value("draft")
      status = "";
    }
    class Post extends Base {
      @DTO.value("published")
      override status = "";
      @DTO.value("untitled")
      title = "";
    }
    class Plain extends Base {
      note = "";
    }

    it("collects parent defaults and lets the subclass override them", async () => {
      const dto = await DtoBuilder.forClass(Post).default();

      expect(dto.createdAt?.toISOString()).toBe("2020-01-01T00:00:00.000Z");
      expect(dto.status).toBe("published");
      expect(dto.title).toBe("untitled");
    });

    it("keeps the parent's own defaults untouched", async () => {
      const dto = await DtoBuilder.forClass(Base).default();

      expect(dto.status).toBe("draft");
      expect((dto as Partial<Post>).title).toBeUndefined();
    });

    it("inherits defaults for a subclass with no decorated fields", async () => {
      const dto = await DtoBuilder.forClass(Plain).default();

      expect(dto.status).toBe("draft");
      expect(dto).toBeInstanceOf(Plain);
    });

    it("keeps sibling classes separate", async () => {
      class A {
        @DTO.value("a")
        tag = "";
      }
      class B {
        @DTO.value("b")
        tag = "";
      }

      expect((await DtoBuilder.forClass(A).default()).tag).toBe("a");
      expect((await DtoBuilder.forClass(B).default()).tag).toBe("b");
    });
  });

  describe("combined with builder options", () => {
    it("lets manual defaults and create() overrides win over decorators", async () => {
      class User {
        @DTO.value("decorated")
        name = "";
        @DTO.value(1)
        level = 0;
      }

      const factory = DtoBuilder.forClass(User, { defaults: { name: "manual" } });
      const dto = await factory.create().level(9).build();

      expect(dto.name).toBe("manual");
      expect(dto.level).toBe(9);
    });

    it("runs a validator against decorated defaults", async () => {
      class User {
        @DTO.value("")
        name = "";
      }

      const factory = DtoBuilder.forClass(User, {
        validator: (user) => {
          if (!user.name) {
            throw new Error("name is required");
          }
        },
      });

      expect(() => factory.default()).toThrow("name is required");
      expect(factory.create().name("Ada").buildSync().name).toBe("Ada");
    });
  });

  describe("misuse", () => {
    function failureOf(define: () => unknown): DtoDecoratorError {
      try {
        define();
      } catch (error) {
        expect(error).toBeInstanceOf(DtoDecoratorError);
        expect(error).toBeInstanceOf(DiagnosticError);
        // D-115: no longer a TypeError.
        expect(error).not.toBeInstanceOf(TypeError);
        return error as DtoDecoratorError;
      }
      throw new Error("expected the class definition to throw");
    }

    it("rejects static fields with a stable code", () => {
      const error = failureOf(() => {
        class Bad {
          @DTO.value(1)
          static count = 0;
        }
        return Bad;
      });
      expect(error.code).toBe("AM3201");
      expect(error.message).toMatch(/^AM3201: DTO default decorators cannot decorate static field "count"/);
      expect(error.detail).toBe(error.message.slice("AM3201: ".length));
      expect(error.name).toBe("DtoDecoratorError");
      expect(isDiagnosticError(error)).toBe(true);
      expect(error.docs).toBe("https://bendat.github.io/autometa/docs/reference/error-codes#am3201");
      expect("exitCode" in error).toBe(false);
    });

    it("rejects private fields with a stable code", () => {
      const error = failureOf(() => {
        class Bad {
          @DTO.value(1)
          #secret = 0;
          reveal() {
            return this.#secret;
          }
        }
        return Bad;
      });
      expect(error.code).toBe("AM3201");
      expect(error.message).toMatch(/private field/);
    });

    it("rejects methods with a stable code", () => {
      const error = failureOf(() => {
        class Bad {
          // @ts-expect-error decorators are for fields only
          @DTO.value(1)
          method() {
            return 1;
          }
        }
        return Bad;
      });
      expect(error.code).toBe("AM3201");
      expect(error.message).toMatch(/can only decorate class fields/);
    });

    it("rejects accessors with a stable code", () => {
      const decorator = DTO.value(1);
      const error = failureOf(() =>
        decorator(undefined, {
          kind: "accessor",
          name: "value",
          static: false,
          private: false,
          metadata: {},
        })
      );
      expect(error.code).toBe("AM3201");
      expect(error.message).toMatch(/"value" is a accessor/);
    });

    it("explains a missing context.metadata with a stable code", () => {
      const decorator = DTO.value(1);
      const error = failureOf(() =>
        decorator(undefined, {
          kind: "field",
          name: "x",
          static: false,
          private: false,
        })
      );
      expect(error.code).toBe("AM3202");
      expect(error.message).toMatch(/^AM3202: DTO default decorators need decorator metadata/);
    });
  });

  describe("Symbol.metadata", () => {
    it("is defined once the package is imported", () => {
      expect(typeof (Symbol as unknown as { metadata?: unknown }).metadata).toBe("symbol");
    });
  });
});
