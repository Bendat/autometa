/**
 * TC39 decorator metadata (`context.metadata`) hangs off `Symbol.metadata`.
 * Node does not define that symbol yet, and TypeScript only emits metadata
 * when the symbol exists at the moment a decorated class is defined.
 *
 * This module runs when `@autometa/dto-builder` is first imported, which is
 * always before a class that uses its decorators is evaluated, so the
 * polyfill is in place in time. It uses `Symbol.for("Symbol.metadata")`, the
 * same fallback esbuild and most polyfills use, so every toolchain agrees on
 * one symbol. An existing native or polyfilled `Symbol.metadata` is kept.
 */
type SymbolWithMetadata = SymbolConstructor & { readonly metadata?: symbol };

export function ensureSymbolMetadata(): symbol {
  const host = Symbol as SymbolWithMetadata;
  if (typeof host.metadata === "symbol") {
    return host.metadata;
  }
  const polyfill = Symbol.for("Symbol.metadata");
  Object.defineProperty(Symbol, "metadata", {
    value: polyfill,
    enumerable: false,
    configurable: true,
    writable: false,
  });
  return polyfill;
}

export const metadataSymbol: symbol = ensureSymbolMetadata();
