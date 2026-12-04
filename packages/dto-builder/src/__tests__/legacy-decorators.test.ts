import { describe, expect, it } from "vitest";
import { DTO, DtoBuilder, Property } from "../index";

/**
 * With `experimentalDecorators` on, the compiler calls a property decorator as
 * `(prototype, propertyKey)`. These tests make that call by hand, which is
 * exactly what the legacy emit does, so legacy projects keep working while the
 * package itself compiles with standard decorators.
 */
describe("legacy (experimentalDecorators) call signature", () => {
  it("records defaults against the constructor of the prototype", async () => {
    class Profile {
      name = "";
      active = true;
      tags: string[] = [];
      createdAt?: Date;
    }
    DTO.value("anonymous")(Profile.prototype, "name");
    DTO.value(false)(Profile.prototype, "active");
    Property(() => ["x"])(Profile.prototype, "tags");
    DTO.date(0)(Profile.prototype, "createdAt");

    const dto = await DtoBuilder.forClass(Profile).default();

    expect(dto.name).toBe("anonymous");
    expect(dto.active).toBe(false);
    expect(dto.tags).toEqual(["x"]);
    expect(dto.createdAt?.getTime()).toBe(0);
  });

  it("inherits and overrides through the prototype chain", async () => {
    class Base {
      status = "";
    }
    DTO.value("draft")(Base.prototype, "status");
    class Child extends Base {
      title = "";
    }
    DTO.value("untitled")(Child.prototype, "title");
    class Override extends Base {}
    DTO.value("final")(Override.prototype, "status");

    expect((await DtoBuilder.forClass(Child).default()).status).toBe("draft");
    expect((await DtoBuilder.forClass(Child).default()).title).toBe("untitled");
    expect((await DtoBuilder.forClass(Override).default()).status).toBe("final");
  });

  it("nests legacy-decorated classes with DTO.dto", async () => {
    class Address {
      city = "";
    }
    DTO.value("Springfield")(Address.prototype, "city");
    class Customer {
      address = new Address();
    }
    DTO.dto(Address)(Customer.prototype, "address");

    const dto = await DtoBuilder.forClass(Customer).default();
    expect(dto.address.city).toBe("Springfield");
  });

  it("mixes with standard decorators in one hierarchy", async () => {
    class Base {
      @DTO.value("standard")
      origin = "";
    }
    class Child extends Base {
      label = "";
    }
    DTO.value("legacy")(Child.prototype, "label");

    const dto = await DtoBuilder.forClass(Child).default();
    expect(dto.origin).toBe("standard");
    expect(dto.label).toBe("legacy");
  });
});
