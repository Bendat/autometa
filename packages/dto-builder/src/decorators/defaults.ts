import { DiagnosticError } from "@autometa/errors";
import type { ClassConstructor } from "../types";
import {
  recordDecoratorDefault,
  recordMetadataDefault,
  type DecoratorDefaultValue,
} from "../metadata/storage";

/**
 * The part of the standard decorator context (`ClassFieldDecoratorContext`)
 * these decorators read. It is declared here instead of imported from the
 * TypeScript lib so the published typings do not depend on a compiler version.
 */
export interface FieldDecoratorContext {
  readonly kind: string;
  readonly name: string | symbol;
  readonly static: boolean;
  readonly private: boolean;
  readonly metadata?: object | undefined;
}

/**
 * A decorator for a class field. It works under both decorator systems, picked
 * by how the compiler calls it:
 *
 * - standard (TC39, TypeScript 5+, no `experimentalDecorators`):
 *   `(undefined, context)`
 * - legacy (`experimentalDecorators`): `(prototype, propertyKey)`
 */
export interface DefaultValueDecorator {
  (value: undefined, context: FieldDecoratorContext): void;
  (target: object, propertyKey: string | symbol): void;
}

export type DtoDecoratorErrorCode = "AM3201" | "AM3202";

/**
 * Thrown when a DTO default decorator cannot record a default: a `DiagnosticError` with `AM3201` (the
 * decorator is on something other than a public instance field) or `AM3202` (the compiler passes no
 * decorator metadata). `code` is stable, so tests and tooling can match it instead of the message text.
 * It fails the class definition, so it has no exit code.
 */
export class DtoDecoratorError extends DiagnosticError {
  readonly code: DtoDecoratorErrorCode;

  constructor(code: DtoDecoratorErrorCode, detail: string) {
    super(code, detail);
    this.name = "DtoDecoratorError";
    this.code = code;
  }
}

function getConstructor(target: object): ClassConstructor<unknown> {
  if ("constructor" in target && target.constructor) {
    return target.constructor as ClassConstructor<unknown>;
  }
  throw new Error(`Unable to resolve constructor for decorated target: ${String(target)}`);
}

function isStandardContext(candidate: unknown): candidate is FieldDecoratorContext {
  return "object" === typeof candidate && null !== candidate;
}

function recordStandard(context: FieldDecoratorContext, definition: DecoratorDefaultValue): void {
  if ("field" !== context.kind) {
    throw new DtoDecoratorError(
      "AM3201",
      `DTO default decorators can only decorate class fields, but "${String(
        context.name
      )}" is a ${context.kind}.`
    );
  }
  if (context.static || context.private) {
    throw new DtoDecoratorError(
      "AM3201",
      `DTO default decorators cannot decorate ${
        context.static ? "static" : "private"
      } field "${String(context.name)}". Builders only set public instance properties.`
    );
  }
  if (!context.metadata) {
    throw new DtoDecoratorError(
      "AM3202",
      `DTO default decorators need decorator metadata (context.metadata) to record "${String(
        context.name
      )}". Use TypeScript 5.2+ or an esbuild/SWC version that supports standard decorator metadata.`
    );
  }
  recordMetadataDefault(context.metadata, context.name, definition);
}

function createFieldDecorator(definition: DecoratorDefaultValue): DefaultValueDecorator {
  return ((targetOrUndefined: unknown, keyOrContext: unknown): void => {
    if (isStandardContext(keyOrContext)) {
      recordStandard(keyOrContext, definition);
      return;
    }
    const ctor = getConstructor(targetOrUndefined as object);
    recordDecoratorDefault(ctor, keyOrContext as string | symbol, definition);
  }) as DefaultValueDecorator;
}

export interface DefaultValueDecoratorSuite {
  value(value: unknown): DefaultValueDecorator;
  factory(factory: (...args: unknown[]) => unknown): DefaultValueDecorator;
  dto<T>(ctor: ClassConstructor<T>): DefaultValueDecorator;
  date(stamp?: number | string): DefaultValueDecorator;
}

export const DefaultValueDecorators: DefaultValueDecoratorSuite = {
  value: (value: unknown): DefaultValueDecorator => {
    return createFieldDecorator({ kind: "value", value });
  },
  factory: (factory: (...args: unknown[]) => unknown): DefaultValueDecorator => {
    return createFieldDecorator({ kind: "factory", factory });
  },
  dto: <T>(ctor: ClassConstructor<T>): DefaultValueDecorator => {
    return createFieldDecorator({ kind: "dto", ctor: ctor as ClassConstructor<unknown> });
  },
  date: (stamp?: number | string): DefaultValueDecorator => {
    const factory = () => {
      if ("number" === typeof stamp) {
        return new Date(stamp);
      }
      if ("string" === typeof stamp && stamp.length > 0) {
        return new Date(stamp);
      }
      return new Date();
    };
    return createFieldDecorator({ kind: "factory", factory });
  },
};

export const DTO = {
  value: DefaultValueDecorators.value,
  factory: DefaultValueDecorators.factory,
  dto: DefaultValueDecorators.dto,
  date: DefaultValueDecorators.date,
};

export function Property(defaultOrFactory: unknown | (() => unknown)): DefaultValueDecorator {
  if ("function" === typeof defaultOrFactory) {
    return DefaultValueDecorators.factory(defaultOrFactory as () => unknown);
  }
  return DefaultValueDecorators.value(defaultOrFactory);
}
