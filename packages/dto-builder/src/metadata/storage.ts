import type { ClassConstructor } from "../types";
import { metadataSymbol } from "./symbol-metadata";

type PropertyKeyLike = string | symbol;

export type DecoratorDefaultValue =
  | { kind: "value"; value: unknown }
  | { kind: "factory"; factory: () => unknown }
  | { kind: "dto"; ctor: ClassConstructor<unknown> };

type DecoratorDefaults = Map<PropertyKeyLike, DecoratorDefaultValue>;

/**
 * Legacy (`experimentalDecorators`) decorators run with the class prototype
 * and know their constructor, so they record into this registry directly.
 */
const registry = new WeakMap<ClassConstructor<unknown>, DecoratorDefaults>();

/**
 * Standard decorators run before the class exists, so they record into the
 * class's `context.metadata` object under this key. The class later exposes
 * that object as `Class[Symbol.metadata]`, which is where `forClass` reads it.
 */
const METADATA_KEY = Symbol.for("@autometa/dto-builder/defaults");

export function recordDecoratorDefault(
  ctor: ClassConstructor<unknown>,
  propertyKey: PropertyKeyLike,
  definition: DecoratorDefaultValue
): void {
  const existing = registry.get(ctor) ?? new Map<PropertyKeyLike, DecoratorDefaultValue>();
  existing.set(propertyKey, definition);
  registry.set(ctor, existing);
}

export function recordMetadataDefault(
  metadata: object,
  propertyKey: PropertyKeyLike,
  definition: DecoratorDefaultValue
): void {
  let own = readOwnMetadataDefaults(metadata);
  if (!own) {
    own = new Map<PropertyKeyLike, DecoratorDefaultValue>();
    Object.defineProperty(metadata, METADATA_KEY, {
      value: own,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }
  own.set(propertyKey, definition);
}

function readOwnMetadataDefaults(metadata: object): DecoratorDefaults | undefined {
  // The metadata object of a subclass inherits from its parent's, so only an
  // own property belongs to this class. Parents are visited separately.
  if (!Object.prototype.hasOwnProperty.call(metadata, METADATA_KEY)) {
    return undefined;
  }
  return (metadata as Record<symbol, DecoratorDefaults>)[METADATA_KEY];
}

function readOwnClassMetadataDefaults(
  ctor: ClassConstructor<unknown>
): DecoratorDefaults | undefined {
  // `Sub[Symbol.metadata]` falls back to the parent's through static
  // inheritance when `Sub` has no decorated members of its own.
  if (!Object.prototype.hasOwnProperty.call(ctor, metadataSymbol)) {
    return undefined;
  }
  const metadata = (ctor as unknown as Record<symbol, unknown>)[metadataSymbol];
  if ("object" !== typeof metadata || null === metadata) {
    return undefined;
  }
  return readOwnMetadataDefaults(metadata);
}

export function getDecoratorDefaults(ctor: ClassConstructor<unknown>): DecoratorDefaults | undefined {
  return registry.get(ctor);
}

/**
 * Collects the defaults declared on `ctor` and every ancestor, whichever
 * decorator flavour recorded them. A subclass overrides its parent's default
 * for the same property.
 */
export function getAggregatedDecoratorDefaults(
  ctor: ClassConstructor<unknown>
): DecoratorDefaults {
  const aggregated = new Map<PropertyKeyLike, DecoratorDefaultValue>();
  const chain: ClassConstructor<unknown>[] = [];
  let current: ClassConstructor<unknown> | undefined = ctor;
  while (current && current !== Object) {
    chain.push(current);
    current = Object.getPrototypeOf(current) as ClassConstructor<unknown> | undefined;
  }

  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const link = chain[index];
    if (!link) {
      continue;
    }
    for (const source of [registry.get(link), readOwnClassMetadataDefaults(link)]) {
      if (!source) {
        continue;
      }
      for (const [property, definition] of source.entries()) {
        aggregated.set(property, definition);
      }
    }
  }

  return aggregated;
}
