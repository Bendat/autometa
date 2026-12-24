import {
  Argument,
  CucumberExpression,
  ParameterType,
  ParameterTypeRegistry,
} from "@cucumber/cucumber-expressions";
import { joinedPattern, rememberPatterns } from "./parameter-flags";

const transformSymbol: unique symbol = Symbol("autometa:cucumber:transform");

export interface ParameterRuntime<World> {
  readonly world: World;
  readonly parameterType: ParameterType<unknown>;
}

export type ParameterTransformFn<World> = (
  values: readonly string[] | null,
  runtime: ParameterRuntime<World>
) => unknown;

type StoredParameterTransformFn = ParameterTransformFn<unknown>;

interface AppAwareParameterType extends ParameterType<unknown> {
  [transformSymbol]?: StoredParameterTransformFn;
}

let extensionsApplied = false;
let originalTransform: typeof ParameterType.prototype.transform | undefined;
let originalGetValue: typeof Argument.prototype.getValue | undefined;
let originalRewrite: RewriteToRegex | undefined;

/**
 * Cucumber's private step from a parsed expression to its RegExp text; `TreeRegexp` also takes a `RegExp` from it.
 * Checked against `@cucumber/cucumber-expressions` 16.1.2. {@link keepUnicodeFlag} refuses a version that differs.
 */
type RewriteToRegex = (node: { readonly type: string }) => string | RegExp;

interface RewritingExpression {
  rewriteToRegex: RewriteToRegex;
  readonly parameterTypes: readonly ParameterType<unknown>[];
  readonly source: string;
}

const expressionPrototype = () => CucumberExpression.prototype as unknown as RewritingExpression;

const seamChanged = () =>
  new Error(
    "Internal error in @autometa/cucumber-expressions: CucumberExpression.rewriteToRegex is not the method this " +
      "package was written for, so a parameter type's u flag cannot be kept. Install the version of " +
      "@cucumber/cucumber-expressions that Autometa was released with (checked against 16.1.2)."
  );

/** True when an expression naming a `u` type is compiled with `u`: the whole chain the wrapper relies on. */
const compilesWithUnicode = (): boolean => {
  const type = new ParameterType("autometaProbe", /p/, String, (text: string) => text, false, false);
  rememberPatterns(type, [/p/u]);
  const registry = new ParameterTypeRegistry();
  registry.defineParameterType(type);
  try {
    return new CucumberExpression("{autometaProbe}", registry).regexp.flags.includes("u");
  } catch {
    return false;
  }
};

function keepUnicodeFlag() {
  const original: unknown = expressionPrototype().rewriteToRegex;
  if (typeof original !== "function" || original.length !== 1) {
    throw seamChanged();
  }
  const rewrite = original as RewriteToRegex;

  expressionPrototype().rewriteToRegex = function rewriteToRegex(this: RewritingExpression, node) {
    const source = rewrite.call(this, node);
    // The whole expression is rewritten last, when every parameter type it names is known.
    return node.type === "EXPRESSION_NODE" ? joinedPattern(source as string, this.parameterTypes, this.source) : source;
  };

  if (!compilesWithUnicode()) {
    expressionPrototype().rewriteToRegex = rewrite;
    throw seamChanged();
  }
  originalRewrite = rewrite;
}

export function attachTransform<World>(
  parameterType: ParameterType<unknown>,
  transform: ParameterTransformFn<World>
) {
  (parameterType as AppAwareParameterType)[transformSymbol] =
    transform as StoredParameterTransformFn;
}

export function applyCucumberExtensions() {
  if (extensionsApplied) {
    return;
  }

  // First, so that a refusal leaves nothing patched.
  keepUnicodeFlag();

  originalTransform = originalTransform ?? ParameterType.prototype.transform;

  ParameterType.prototype.transform = function transform(
    this: AppAwareParameterType,
    thisObj: unknown,
    groupValues: readonly string[] | null
  ) {
    const transformFn = this[transformSymbol];
    if (transformFn) {
      return transformFn(groupValues ?? null, {
        world: thisObj,
        parameterType: this,
      });
    }
    const normalized = groupValues ? [...groupValues] : [];
    if (!originalTransform) {
      throw new Error("Cucumber extensions have not been initialised correctly");
    }
    return originalTransform.call(this, thisObj, normalized);
  } as unknown as typeof ParameterType.prototype.transform;

  originalGetValue = originalGetValue ?? (Argument.prototype.getValue as typeof Argument.prototype.getValue);

  Argument.prototype.getValue = function getValue<T>(
    this: Argument,
    context?: unknown
  ): T {
    const group = this.group;
    let values: readonly string[] | null = null;

    if (group) {
      const childValues = group.children
        ?.map((child: { value?: string | undefined }) => child.value)
        .filter((value: string | undefined): value is string => value !== undefined);

      if (childValues && childValues.length > 0) {
        values = childValues;
      } else if (group.value !== undefined && group.value !== null) {
        values = [group.value];
      } else if (group.values) {
        values = group.values;
      }
    }

    const parameterType = this.parameterType as AppAwareParameterType | undefined;
    const transformFn = parameterType?.[transformSymbol];
    if (transformFn && parameterType) {
      return transformFn(values, {
        world: context as unknown,
        parameterType,
      }) as T;
    }

    if (!originalGetValue) {
      throw new Error("Cucumber extensions have not been initialised correctly");
    }

    return originalGetValue.call(this, context) as T;
  };

  extensionsApplied = true;
}

/** Not supported: it may change or go in any release. */
export function resetCucumberExtensions() {
  if (!extensionsApplied) {
    return;
  }

  if (originalTransform) {
    ParameterType.prototype.transform = originalTransform;
  }

  if (originalGetValue) {
    Argument.prototype.getValue = originalGetValue;
  }

  if (originalRewrite) {
    expressionPrototype().rewriteToRegex = originalRewrite;
  }

  extensionsApplied = false;
}
