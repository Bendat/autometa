import type {
	HookDefinition,
	ScopeNode,
	ScopePlan,
	SourceRef,
	StepDefinition,
} from "@autometa/scopes";

/**
 * Builds the plan of a derived (group) environment by layering the root-level
 * steps and hooks of its parent environment underneath the group's own.
 *
 * This runs at plan time (every `getPlan()` call), not at registration time, so
 * it observes definitions registered on the parent before or after the group
 * environment was created. Definitions are shared by reference: each keeps its
 * `source`, which is what module step scoping uses to decide visibility.
 *
 * Only definitions registered directly on the parent's root scope are inherited.
 * Definitions nested in an explicit `feature(...)`/`rule(...)` scope stay where
 * they were declared.
 *
 * Ordering:
 * - steps: the group's own definitions come first so they win over an inherited
 *   definition that matches the same text (first match wins at plan build time).
 * - hooks: inherited hooks come first, so parent hooks run before group hooks
 *   when they share an `order`.
 *
 * Duplicates are dropped, preferring the group's own definition. Two definitions
 * are duplicates when they are the same object, or when they were produced by
 * the same registration call site (same type/keyword, expression/description
 * and source file, line and column). The latter is what makes a shared
 * `installCommonSteps(env)` style installer, called against both the parent and
 * the group, collapse into a single definition.
 */
export function composeInheritedPlan<World>(
	own: ScopePlan<World>,
	parent: ScopePlan<World>
): ScopePlan<World> {
	const seenSteps = new Set<string>();
	const seenHooks = new Set<string>();
	const ownStepObjects = new Set<StepDefinition<World>>(own.root.steps);
	const ownHookObjects = new Set<HookDefinition<World>>(own.root.hooks);

	for (const step of own.root.steps) {
		const key = stepKey(step);
		if (key) seenSteps.add(key);
	}
	for (const hook of own.root.hooks) {
		const key = hookKey(hook);
		if (key) seenHooks.add(key);
	}

	const inheritedSteps: StepDefinition<World>[] = [];
	for (const step of parent.root.steps) {
		if (ownStepObjects.has(step)) continue;
		const key = stepKey(step);
		if (key) {
			if (seenSteps.has(key)) continue;
			seenSteps.add(key);
		}
		inheritedSteps.push(step);
	}

	const inheritedHooks: HookDefinition<World>[] = [];
	for (const hook of parent.root.hooks) {
		if (ownHookObjects.has(hook)) continue;
		const key = hookKey(hook);
		if (key) {
			if (seenHooks.has(key)) continue;
			seenHooks.add(key);
		}
		inheritedHooks.push(hook);
	}

	if (inheritedSteps.length === 0 && inheritedHooks.length === 0) {
		return own;
	}

	const root: ScopeNode<World> = {
		...own.root,
		steps: [...own.root.steps, ...inheritedSteps],
		hooks: [...inheritedHooks, ...own.root.hooks],
	};

	const stepsById = new Map(own.stepsById);
	for (const step of inheritedSteps) {
		stepsById.set(step.id, step);
	}
	const hooksById = new Map(own.hooksById);
	for (const hook of inheritedHooks) {
		hooksById.set(hook.id, hook);
	}
	const scopesById = new Map(own.scopesById);
	scopesById.set(root.id, root);

	return {
		...own,
		root,
		stepsById,
		hooksById,
		scopesById,
	};
}

function sourceKey(source: SourceRef | undefined): string | undefined {
	if (!source?.file) {
		return undefined;
	}
	return `${source.file}:${source.line ?? ""}:${source.column ?? ""}`;
}

function stepKey<World>(step: StepDefinition<World>): string | undefined {
	const source = sourceKey(step.source);
	return source ? `step|${step.keyword}|${String(step.expression)}|${source}` : undefined;
}

function hookKey<World>(hook: HookDefinition<World>): string | undefined {
	const source = sourceKey(hook.source);
	return source ? `hook|${hook.type}|${hook.description ?? ""}|${source}` : undefined;
}
