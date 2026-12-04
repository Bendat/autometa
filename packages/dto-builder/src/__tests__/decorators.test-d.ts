/**
 * Compiled by `tsc` (TypeScript 5+, standard decorators) as part of
 * `type-check`. The file only needs to compile: it proves the decorator types
 * accept `ClassFieldDecoratorContext`, so a mismatch fails the type-check.
 */
import { DefaultValueDecorators, DTO, DtoBuilder, Property } from "../index";

class Address {
  @DTO.value("Main St")
  street = "";
}

export class Customer {
  @DTO.value("anonymous")
  name = "";
  @DTO.factory(() => [] as string[])
  tags: string[] = [];
  @DTO.dto(Address)
  address = new Address();
  @DTO.date()
  createdAt?: Date;
  @Property(0)
  visits = 0;
  @Property(() => true)
  active = false;
  @DefaultValueDecorators.value("x")
  extra = "";
}

export const customer = DtoBuilder.forClass(Customer).create().name("Ada").buildSync();
export const nameOfCustomer: string = customer.name;
