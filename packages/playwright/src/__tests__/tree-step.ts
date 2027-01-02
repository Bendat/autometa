import { sharedState } from "@autometa/errors";
import { runInStepScope } from "@autometa/executor";
import { createTreeEnvironment, getRegistry, readNode } from "@autometa/suite-tree";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Runs a step on a suite tree node the way the executor does, and gives back the assertion records it wrote. */
export interface Ran {
  readonly rows: Record<string, any>[];
  readonly error: any;
}

const chainOf = (meta: any): any[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

export async function runStep(node: any, body: (world: Record<string, any>) => unknown): Promise<Ran> {
  const rows: Record<string, any>[] = [];
  const attachApi = sharedState<unknown>("@autometa/executor/attach-api", 1, "@autometa/assertions");
  let open = true;
  attachApi.set({
    tryGetAttachmentContext: () => (open ? { pickle: { id: "p" }, step: { id: "s" } } : undefined),
    attach: async (data: string) => void rows.push(JSON.parse(data)),
  });
  node.Given(`a check ${getRegistry().registrations.length}`, body as never);
  const meta = readNode(node) as any;
  const registrations = getRegistry().registrations;
  const { steps } = createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry: any) => entry.kind === "step"),
    hooks: [],
  } as never) as any;
  let error: unknown;
  try {
    await runInStepScope(async () => steps[steps.length - 1]?.handler({}));
  } catch (caught) {
    error = caught;
  } finally {
    open = false;
    attachApi.clear();
  }
  return { rows, error };
}
