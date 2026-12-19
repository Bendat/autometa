// Optional standard decorators (TC39, TypeScript 5, `experimentalDecorators` off, no `reflect-metadata`) for class composition
// (D-177). `@injectable({ deps, scope })` is the decorator form of `static deps` and `static scope`: the same mechanism, which
// `provide(Class)` reads. `@inject(dep) accessor field` is for a dep that is read from a field, not the constructor.
//
// Nothing here is needed to use `provide`: it is sugar over what the class says about itself. A toolchain that cannot compile
// standard decorators gets a clear error at the first decorated class instead of a class that is silently wrong.
import { invalid } from "./errors";
import { assignInjected, classComposition, configureClass, injectedInto, type Injection, type PendingAccessor, type Buildable, type Dep, type Provided, type Values, type Wired } from "./provide";
import type { NotRunScope } from "./types";
import { isNamedToken } from "./provide";

// The `@inject` accessors of a class reach its `@injectable` through `context.metadata`, which a standard compiler gives to the
// member decorators and the class decorator of one class alike. A compiler that gives none (a runtime with no `Symbol.metadata`)
// leaves them pending, and `@injectable` takes the ones that are accessors of the class it decorates: a class defined in the
// meantime, by another class decorator, does not take the outer class's. Both are shared, as the rest of what `provide` reads,
// so the two decorators may be of two copies.
// Node does not define `Symbol.metadata`, and TypeScript (5.2 or later) passes `context.metadata` only when the symbol exists as a
// decorated class is defined. A class that uses `@inject` imports it first, so defining the symbol here is in time. It is the
// symbol esbuild falls back to (`Symbol.for("Symbol.metadata")`), so every compiler agrees on one; a symbol the runtime or a
// polyfill already has is kept. This is a deliberate global, defined the same way by `@autometa/dto-builder` (see "State shared between copies of a package").
if (typeof (Symbol as { metadata?: unknown }).metadata !== "symbol") {
  Object.defineProperty(Symbol, "metadata", { value: Symbol.for("Symbol.metadata"), enumerable: false, configurable: true, writable: false });
}

const INJECTED = Symbol.for("@autometa/suite-tree/injected-accessors");

const metadataOf = (context: unknown): Record<symbol, unknown> | undefined => {
  const metadata = (context as { metadata?: unknown } | undefined)?.metadata;
  return typeof metadata === "object" && metadata !== null ? (metadata as Record<symbol, unknown>) : undefined;
};

const WHY =
  "Autometa's decorators are standard (TC39) decorators: TypeScript 5 with `experimentalDecorators` off, or a compiler with the same support (esbuild 0.21 or later, Babel's 2023-05 decorators). " +
  "This compiler did not call the decorator the standard way. Use `static deps = [...] as const` and `provide(Class)` instead, which need no decorator.";

export interface InjectableOptions<D extends readonly Dep[], S extends NotRunScope> {
  /** What the constructor takes, in order. The compiler checks it against the constructor's parameters. */
  readonly deps?: D;
  readonly scope?: S;
}

/**
 * Class decorator, `@injectable`: the deps and the scope of a class, written on it. The `deps` list, such as `Till` and `http`,
 * must match the constructor's parameters, in order (a compile error says what was expected and what was listed). The guide's
 * Decorators section shows a worked class (a decorator cannot be shown in a doc comment: its `@` would start a tag).
 *
 * `provide(Orders)` then declares the fixture. The scope in the decorator is applied when the fixture is built; the *type* of the
 * fixture takes its scope from `static scope = "worker" as const` or from `provide(Class, { scope })`, which a decorator cannot
 * change, so state a non-default scope there as well.
 *
 * @see https://bendat.github.io/autometa/docs/how-to/steps-and-data/compose-fixtures-from-classes#decorators
 */
export function injectable<const D extends readonly Dep[] = readonly [], S extends NotRunScope = "scenario">(
  options: InjectableOptions<D, S> = {}
): <C extends Buildable>(target: C & Wired<C, D>, context: ClassDecoratorContext) => void {
  return (target: unknown, context?: unknown) => {
    if ((context as { kind?: unknown } | undefined)?.kind !== "class") {
      throw invalid(`@injectable needs a class, and ${WHY}`);
    }
    const deps = options.deps ?? [];
    deps.forEach((dep, index) => {
      if (typeof dep !== "function" && !isNamedToken(dep)) {
        throw invalid(`@injectable: dep ${index + 1} is neither a class nor a named token (named(node, "http")). A dep that is undefined is usually a circular import.`);
      }
    });
    const metadata = metadataOf(context);
    let taken: Injection[];
    if (metadata !== undefined) {
      // The metadata of a subclass inherits that of its base: the base's accessors are the base's, given through its own config.
      taken = Object.prototype.hasOwnProperty.call(metadata, INJECTED) ? [...(metadata[INJECTED] as Injection[])] : [];
    } else {
      const state = classComposition();
      const prototype = (target as { prototype?: object }).prototype;
      const isOurs = (entry: PendingAccessor): boolean =>
        prototype !== undefined && typeof Object.getOwnPropertyDescriptor(prototype, entry.name)?.get === "function";
      taken = state.pending.filter(isOurs).map(({ dep, key }) => ({ dep, key }));
      state.pending = state.pending.filter((entry) => !isOurs(entry));
    }
    configureClass(target as object, {
      ...(options.deps === undefined ? {} : { deps: options.deps }),
      ...(options.scope === undefined ? {} : { scope: options.scope }),
      injected: taken,
    });
  };
}

/**
 * Accessor decorator, `@inject(http)`: the field is given the instance of `dep` once the class is built (so not inside its
 * constructor: a dep the constructor needs is a constructor parameter). For a dep that is easier to read as a field than to
 * pass through a constructor. The class must be `@injectable()`, so the engine knows to build the dep first. With a plain
 * `new`, the field is not set: assign it, as a unit test does.
 *
 * @see https://bendat.github.io/autometa/docs/how-to/steps-and-data/compose-fixtures-from-classes#decorators
 */
export function inject<D extends Dep>(
  dep: D
): <This extends object, V>(
  target: ClassAccessorDecoratorTarget<This, V>,
  context: ClassAccessorDecoratorContext<This, [Provided<D>] extends [V] ? V : never>
) => ClassAccessorDecoratorResult<This, V> {
  return ((_target: unknown, context?: unknown) => {
    if ((context as { kind?: unknown } | undefined)?.kind !== "accessor") {
      throw invalid(`@inject needs a class accessor (\`@inject(dep) accessor field\`), and ${WHY}`);
    }
    if (typeof dep !== "function" && !isNamedToken(dep)) {
      throw invalid("@inject(dep): dep is a class or a named token (named(node, \"http\")). A dep that is undefined is usually a circular import.");
    }
    // Each accessor has storage of its own: two that inject one token are two slots, and a write to one leaves the other.
    const key = Symbol(String((context as { name?: unknown }).name));
    const metadata = metadataOf(context);
    if (metadata !== undefined) {
      const own = Object.prototype.hasOwnProperty.call(metadata, INJECTED) ? (metadata[INJECTED] as Injection[]) : [];
      metadata[INJECTED] = [...own, { dep, key }];
    } else {
      if ((context as { private?: unknown }).private === true) {
        throw invalid(
          `@inject cannot give the private accessor ${String((context as { name?: unknown }).name)} its dep: this compiler gave no decorator metadata, ` +
            "and without it a private accessor cannot be found on its class. Compile with TypeScript 5.2 or later or esbuild 0.21 or later, " +
            "which pass the metadata, or make the accessor public."
        );
      }
      classComposition().pending.push({ name: (context as { name: string | symbol }).name, dep, key });
    }
    // The accessor reads what its instance was given, and a write is what a unit test assigns: both are the accessor's own slot of the instance.
    return {
      get(this: object) {
        return injectedInto(this, key);
      },
      set(this: object, value: unknown) {
        assignInjected(this, key, value);
      },
    };
  }) as never;
}

export type { Values };
