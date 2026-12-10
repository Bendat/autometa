import {
  CucumberExpression,
  ParameterType,
  ParameterTypeRegistry,
  RegularExpression,
} from "@cucumber/cucumber-expressions";

import type { ExpressionSpec } from "./model";

/** One step expression, compiled once so many step texts can be tried against it. */
export type CompiledExpression = {
  /** True when the step text matches the expression. */
  readonly matches: (text: string) => boolean;
  /**
   * Why a Cucumber expression did not compile. A run then treats the expression as a plain string
   * (the text must equal it exactly), and so does `matches`.
   */
  readonly problem?: string;
  /**
   * True when the expression names a parameter type this process does not know, so a stand-in that
   * matches any text was used. `matches` can then say yes where a run says no, never the reverse.
   */
  readonly approximate: boolean;
};

/** What a registry has to do for an expression to be compiled against it (the cucumber-expressions registry does). */
export type ParameterRegistryLike = Pick<ParameterTypeRegistry, "lookupByTypeName" | "lookupByRegexp" | "defineParameterType">;

/** True for an object shaped like the cucumber-expressions registry. */
export const isParameterRegistry = (value: unknown): value is ParameterTypeRegistry =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as ParameterTypeRegistry).lookupByTypeName === "function" &&
  typeof (value as ParameterTypeRegistry).defineParameterType === "function";

/**
 * The registry a runner's plan exposes: either the registry itself, or the adapter that holds it as
 * `registry`. Anything else is `undefined`.
 */
export const registryFrom = (value: unknown): ParameterTypeRegistry | undefined => {
  if (isParameterRegistry(value)) {
    return value;
  }
  const inner = (value as { registry?: unknown } | undefined)?.registry;
  return isParameterRegistry(inner) ? inner : undefined;
};

const undefinedTypeName = (error: unknown): string | undefined => {
  const name = (error as { undefinedParameterTypeName?: unknown } | null)?.undefinedParameterTypeName;
  return typeof name === "string" ? name : undefined;
};

/** The explanation of a compile error without the echoed expression and caret: "<what> (column N)". */
const messageOf = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  const lines = message.split("\n");
  const caret = lines.findIndex((line) => line.trim().startsWith("^"));
  if (caret === -1) {
    return message;
  }
  const column = /column (\d+)/u.exec(lines[0] ?? "")?.[1];
  const explanation = lines
    .slice(caret + 1)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(" ");
  return column ? `${explanation} (column ${column})` : explanation;
};

/**
 * Compiles step expressions the way a run does, without running anything.
 *
 * With a `registry` (the one the definition's runner uses, from the live table) the compile is
 * exact: an expression naming a parameter type the registry lacks does not compile, and falls back to
 * a literal string, as in a run. Without one the standard Cucumber types are known; a type the
 * runner defines (`{drinkSize}`) is replaced by one that matches any text and the expression is
 * marked `approximate`.
 */
export const createExpressionCompiler = (registry?: ParameterTypeRegistry): ((spec: ExpressionSpec) => CompiledExpression) => {
  // Shared by every approximate compile; it holds the standard types and the stand-ins added so far.
  const lenient = new ParameterTypeRegistry();
  const standIns = new Set<string>();

  return (spec) => {
    if (spec.kind === "regexp" && spec.groups === "strings") {
      // A suite-tree step matches with its own pattern: no parameter type is consulted, so two types sharing a pattern
      // cannot refuse it (D-100 1.2). The same decision as the run's matcher in @autometa/test-builder.
      const pattern = new RegExp(spec.source, spec.flags);
      return { matches: (text) => pattern.exec(text) !== null, approximate: false };
    }
    if (spec.kind === "regexp") {
      const evaluator = new RegularExpression(new RegExp(spec.source, spec.flags), registry ?? lenient);
      return { matches: (text) => evaluator.match(text) !== null, approximate: false };
    }

    const literal = (problem: string): CompiledExpression => ({
      matches: (text) => text === spec.source,
      problem,
      approximate: false,
    });

    if (registry) {
      try {
        const expression = new CucumberExpression(spec.source, registry);
        return { matches: (text) => expression.match(text) !== null, approximate: false };
      } catch (error) {
        return literal(messageOf(error));
      }
    }

    const usesStandIn = (): boolean => Array.from(standIns).some((name) => spec.source.includes(`{${name}}`));
    // Each retry defines one more stand-in, so the loop ends after as many tries as the expression has parameters.
    for (let attempt = 0; attempt < 64; attempt += 1) {
      try {
        const expression = new CucumberExpression(spec.source, lenient);
        return { matches: (text) => expression.match(text) !== null, approximate: usesStandIn() };
      } catch (error) {
        const missing = undefinedTypeName(error);
        if (missing === undefined) {
          return literal(messageOf(error));
        }
        lenient.defineParameterType(new ParameterType(missing, /.*/, Object, (value: unknown) => value, false, false));
        standIns.add(missing);
      }
    }
    return literal(`${spec.source} names too many parameter types`);
  };
};
