---
"@autometa/dto-builder": minor
---

The `DTO.value`, `DTO.factory`, `DTO.dto`, `DTO.date`, `Property` and `DefaultValueDecorators` field decorators now work as standard (TC39, TypeScript 5.2+) decorators, so `@autometa/dto-builder` no longer needs `experimentalDecorators`. Defaults are recorded on `context.metadata`, and importing the package defines `Symbol.metadata` where the runtime lacks it. Projects that still compile with `experimentalDecorators: true` keep working unchanged, because the decorators detect how they are called, and `DtoBuilder.forClass(Ctor, { defaults })` remains the decorator-free option. Static fields, private fields, methods and accessors now throw a `TypeError` naming the member. The decorators' types are now overloaded (`DefaultValueDecorator`) instead of `PropertyDecorator`, and `FieldDecoratorContext` is exported. This lets the class-based step package use standard decorators without conflicting with dto-builder.
