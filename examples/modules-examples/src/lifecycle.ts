/**
 * Appends `entry` to a scenario's lifecycle record and prints it as `[lifecycle] <scenario name> :: <entry>`.
 *
 * The hooks of every node call it. The printed trace is what the integration playbook checks for the order of the
 * `After` hooks, which no step can observe.
 */
export function recordLifecycle(lifecycle: string[], scenarioName: string, entry: string): void {
  lifecycle.push(entry);
  // eslint-disable-next-line no-console -- the trace is part of the example's output
  console.log(`[lifecycle] ${scenarioName} :: ${entry}`);
}
