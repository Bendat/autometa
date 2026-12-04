# @autometa/dto-builder

> Work in progress rewrite of the Autometa DTO builder utilities.

The legacy implementation now lives in `.reference/dto-builder` for parity checks while
the new TypeScript-first API evolves inside `src/`.

## Current Status

- `DtoBuilder.forInterface` and `DtoBuilder.forClass` expose immutable builders with fluent property accessors.
- Defaults, validators, and the new metadata pipeline compose through blueprint helpers.
- Builder instances support strong typing for declared properties plus dynamic helpers (`assign`, flexible `append`, `attach`) for test payloads and ad-hoc fields.
- Decorator-driven defaults are supported via `DefaultValueDecorators`/`DTO`/`Property` (standard decorators; legacy ones still work), feeding into the metadata resolver automatically.

## Usage

```ts
import { DtoBuilder } from "@autometa/dto-builder";

interface UserDto {
	id: number;
	name: string;
	tags: string[];
	profile?: { name: string; active: boolean };
}

const factory = DtoBuilder.forInterface<UserDto>({
	defaults: {
		id: () => 0,
		name: "anonymous",
		tags: () => [],
		profile: () => ({ name: "", active: false }),
	},
	validator: (dto) => {
		if (!dto.name) {
			throw new Error("name is required");
		}
	},
});

const dto = await factory
	.create()
	.set("id", 42)
	.tags((tags) => tags.append("beta").prepend("alpha"))
	.merge("profile", { active: true })
	.profile((profile) => profile.name("Alice"))
	.assign("featureFlag", true)
	.append("auditLog", { type: "update", data: { field: "tags" } })
	.attach("metadata", "traceId", "abc-123")
	.build();

// dto => {
//   id: 42,
//   name: "anonymous",
//   tags: ["alpha", "beta"],
//   profile: { name: "Alice", active: true },
//   featureFlag: true,
//   auditLog: [{ type: "update", data: { field: "tags" } }],
//   metadata: { traceId: "abc-123" },
// }
```

Builders created with `DtoBuilder.forClass(SomeCtor)` behave the same but guarantee the
result is an instance of `SomeCtor`. Defaults come from field decorators, from the
`defaults` option, or from both (the option wins).

### Decorators

`DTO.value`, `DTO.factory`, `DTO.dto`, `DTO.date`, `Property` and `DefaultValueDecorators`
declare defaults on class fields. They are **standard (TC39) decorators**, so they need no
`experimentalDecorators`, no `emitDecoratorMetadata` and no `reflect-metadata`.

```ts
import { DTO, DtoBuilder, Property } from "@autometa/dto-builder";

class Address {
	@DTO.value("Main St")
	street = "";
}

class Customer {
	@DTO.value("anonymous")
	name = "";

	@Property(() => [] as string[]) // a function is a factory, anything else a value
	tags: string[] = [];

	@DTO.dto(Address) // nested instance with its own decorated defaults
	address = new Address();

	@DTO.date("2024-01-01T00:00:00.000Z")
	createdAt?: Date;
}

const customer = DtoBuilder.forClass(Customer).create().name("Ada").buildSync();
// Customer { name: "Ada", tags: [], address: Address { street: "Main St" }, createdAt: 2024-01-01 }
```

Requirements: TypeScript 5.2+ with `experimentalDecorators` off, or esbuild 0.21+ (Vitest 2+).
Decorated defaults live in the class's decorator metadata; importing this package defines
`Symbol.metadata` when the runtime lacks it.

Decorators apply to public instance fields. Static fields, `#private` fields, methods and
accessors throw a `DtoDecoratorError` (a `TypeError`) naming the member, with
`code: "AUTOMETA_DTO_UNSUPPORTED_DECORATOR_TARGET"`. A toolchain that passes no
`context.metadata` throws the same error class with
`code: "AUTOMETA_DTO_DECORATOR_METADATA_MISSING"`.

#### Without decorators

Decorators are optional. Pass the same defaults as options:

```ts
const orders = DtoBuilder.forClass(Order, {
	defaults: { id: () => crypto.randomUUID(), quantity: 1, notes: () => [] },
});
```

#### Still on `experimentalDecorators`?

The decorators detect how they are called, so a project compiled with
`experimentalDecorators: true` keeps working with no code change. Moving to standard
decorators needs no change to the classes either: remove `experimentalDecorators` and
`emitDecoratorMetadata` from `tsconfig.json` and use TypeScript 5.2+. Other libraries that
rely on legacy-only features (parameter decorators, `reflect-metadata`) must be moved or kept
in a separate compilation, because one compilation uses one decorator form. Full before/after
examples are on the documentation website under Reference, DTO Builder.

### Extending factories

Factories can be extended to override defaults and add custom builder methods:

```ts
const adminFactory = factory.extend({
	defaults: { name: "admin" },
	methods: {
		asAdmin() {
			return this.tags((tags) => tags.append("admin"));
		},
	},
});

await adminFactory.create().asAdmin().build();
```

### Dynamic helper methods

- `assign(key, value)` writes directly to the builder state for declared or ad-hoc keys.
- `append(key, value)` works on both typed array properties and dynamically introduced arrays.
- `attach(key, subKey, value)` creates or updates nested objects (defaults are cloned first so they stay isolated).
- Object-valued fluent properties accept a callback overload, e.g. `profile((p) => p.name("Eve").active(true))`, which supplies a nested builder scoped to that property.
 - Array-valued fluent properties accept a callback overload that exposes an immutable list editor, e.g. `tags((list) => list.append("beta"))`.

These helpers complement the typed primitives (`set`, `update`, `merge`, `derive`, `build`) and mirror the flexibility offered by the legacy builder. Callback overloads are available for object and array properties.

## Development

```bash
pnpm install
pnpm --filter @autometa/dto-builder build
```

## Testing

```bash
pnpm --filter @autometa/dto-builder test
```
