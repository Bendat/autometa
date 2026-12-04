import {
  Node,
  type ObjectLiteralExpression,
  type ObjectLiteralElementLike,
} from "ts-morph";
import { defineRule } from "../define-rule";
import { autometaImports, referencesOf } from "../imports";
import type { RuleContext } from "../../types";

/** v0 key to cucumber-js key (D-27). `regexpPattern` is v0's deprecated spelling. */
const KEY_RENAMES: Readonly<Record<string, string>> = {
  regex: "regexp",
  regexpPattern: "regexp",
  transform: "transformer",
};

/** v0 keys with no cucumber-js counterpart. */
const UNSUPPORTED_KEYS = new Set(["type", "primitive"]);

function keyOf(element: ObjectLiteralElementLike): string | undefined {
  if (
    Node.isPropertyAssignment(element) ||
    Node.isMethodDeclaration(element) ||
    Node.isShorthandPropertyAssignment(element)
  ) {
    return element.getName();
  }
  return undefined;
}

function renameKey(element: ObjectLiteralElementLike, target: string): void {
  if (Node.isShorthandPropertyAssignment(element)) {
    // `{ regex }` becomes `{ regexp: regex }`.
    const name = element.getName();
    element.replaceWithText(`${target}: ${name}`);
    return;
  }
  if (Node.isPropertyAssignment(element) || Node.isMethodDeclaration(element)) {
    element.getNameNode().replaceWithText(target);
  }
}

function transformDefinition(
  definition: ObjectLiteralExpression,
  context: RuleContext
): void {
  const elements = definition.getProperties();
  const keys = new Map<string, ObjectLiteralElementLike>();
  for (const element of elements) {
    const key = keyOf(element);
    if (key !== undefined) keys.set(key, element);
  }

  for (const element of elements) {
    const key = keyOf(element);
    if (key === undefined) {
      context.report(
        element,
        "AM9012",
        "A spread or computed key in a parameter type definition cannot be inspected. Check it uses regexp and transformer."
      );
      continue;
    }
    if (UNSUPPORTED_KEYS.has(key)) {
      context.report(
        element,
        "AM9010",
        `The "${key}" key has no cucumber-js equivalent. Replace it with a transformer.`
      );
      continue;
    }
    const target = KEY_RENAMES[key];
    if (target === undefined) continue;
    const clash = [...keys.keys()].some(
      (other) => other !== key && KEY_RENAMES[other] === target
    );
    if (clash || (keys.has(target) && target !== key)) {
      context.report(
        element,
        "AM9013",
        `"${key}" and another key both map to "${target}". Keep one by hand.`
      );
      continue;
    }
    renameKey(element, target);
  }

  // After renaming, a two-parameter transformer still expects v0's `app`.
  const transformer = definition.getProperty("transformer");
  const fn =
    transformer && Node.isPropertyAssignment(transformer)
      ? transformer.getInitializer()
      : transformer;
  if (
    fn &&
    (Node.isArrowFunction(fn) ||
      Node.isFunctionExpression(fn) ||
      Node.isMethodDeclaration(fn)) &&
    fn.getParameters().length > 1
  ) {
    context.report(
      transformer ?? fn,
      "AM9011",
      "v0 passed the app as the transformer's last argument. In v1 `this` is the world; rewrite the second parameter."
    );
  }
}

export const parameterTypeKeys = defineRule({
  name: "parameter-type-keys",
  description:
    "Rename defineParameterType keys to the cucumber-js shape: regex to regexp, transform to transformer.",
  since: "D-27",
  transform(sourceFile, context) {
    const target = [...autometaImports(sourceFile).values()].find(
      (candidate) => candidate.importedName === "defineParameterType"
    );
    if (!target) return;

    for (const use of referencesOf(sourceFile, target)) {
      const call = use.getParent();
      if (!Node.isCallExpression(call) || call.getExpression() !== use) {
        continue;
      }
      for (const argument of call.getArguments()) {
        if (Node.isObjectLiteralExpression(argument)) {
          transformDefinition(argument, context);
        } else {
          context.report(
            argument,
            "AM9012",
            "This parameter type definition is not an object literal, so its keys cannot be checked. Check it uses regexp and transformer."
          );
        }
      }
    }
  },
});
