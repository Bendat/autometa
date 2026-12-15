/**
 * Two standard (TC39) decorators, written for this example: no `experimentalDecorators`, no `reflect-metadata`.
 * A standard decorator is called with the thing it decorates and a `context` object that says what that is. The
 * legacy kind has no context, so each decorator checks for it: the example fails loudly if a host compiles the
 * file as legacy decorators.
 */

/** The labels class decorators have recorded, by class. */
const labels = new WeakMap<object, string>();

/** What a class decorator recorded for `cls`, or `undefined` when it carries none. */
export const labelOf = (cls: object): string | undefined => labels.get(cls);

/** What `@audited` recorded since the last `clearAudit()`: one `field:value` line per write. */
const auditLog: string[] = [];

export const audit = (): readonly string[] => [...auditLog];
export const clearAudit = (): void => {
  auditLog.length = 0;
};

const requireContext = (decorator: string, context: unknown): DecoratorContext => {
  if (typeof context !== "object" || context === null) {
    throw new Error(`@${decorator} was called as a legacy decorator: the file was not compiled as standard decorators`);
  }
  return context as DecoratorContext;
};

/** A class decorator: gives the class a label, read back with `labelOf(cls)`. */
export function labelled(label: string) {
  return function <Class extends abstract new (...args: never[]) => unknown>(cls: Class, context: ClassDecoratorContext<Class>): void {
    const { kind } = requireContext("labelled", context);
    if (kind !== "class") throw new Error(`@labelled decorates a class, not a ${kind}`);
    context.addInitializer(function () {
      labels.set(this, `${label} (${String(context.name)})`);
    });
  };
}

/** A decorator for an `accessor` field: every write is recorded in the audit log. */
export function audited<This, Value>(
  target: ClassAccessorDecoratorTarget<This, Value>,
  context: ClassAccessorDecoratorContext<This, Value>
): ClassAccessorDecoratorResult<This, Value> {
  const { kind } = requireContext("audited", context);
  if (kind !== "accessor") throw new Error(`@audited decorates an accessor field, not a ${kind}`);
  return {
    get() {
      return target.get.call(this);
    },
    set(value) {
      auditLog.push(`${String(context.name)}=${String(value)}`);
      target.set.call(this, value);
    },
  };
}
