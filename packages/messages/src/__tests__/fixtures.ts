import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { IdGenerator, type Envelope } from "@cucumber/messages";
import type { TestEvent } from "@autometa/events";
import { expect } from "vitest";

import {
  MessagesMapper,
  createMeta,
  serializeEnvelope,
  type DefinitionCatalogue,
  type FeatureFailure,
  type MapperOptions,
} from "../index.js";

export const META = createMeta({
  implementationVersion: "1.0.0-test",
  runtimeVersion: "22.0.0",
  osName: "linux",
  osVersion: "6.0.0",
  cpuName: "x64",
});

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Runs `events` through a mapper with deterministic ids, between `start` and `finish`, and returns
 * every envelope written, in order.
 */
export function mapRun(options: {
  readonly sources: Readonly<Record<string, string>>;
  readonly events: readonly TestEvent[];
  readonly preload?: boolean;
  readonly catalogue?: DefinitionCatalogue;
  readonly featureFailures?: readonly FeatureFailure[];
  readonly success?: boolean;
  readonly mapper?: Partial<MapperOptions>;
  readonly startAt?: number;
  readonly finishAt?: number;
}): Envelope[] {
  const warnings: string[] = [];
  const mapper = new MessagesMapper({
    newId: IdGenerator.incrementing(),
    readSource: (uri) => options.sources[uri],
    onWarning: (message) => warnings.push(message),
    ...options.mapper,
  });
  const first = options.events[0]?.timestamp ?? 0;
  const last = options.events[options.events.length - 1]?.timestamp ?? first;
  const out: Envelope[] = mapper.start({
    timestamp: options.startAt ?? first - 1,
    meta: META,
    ...(options.preload === false ? {} : { features: Object.keys(options.sources) }),
    ...(options.catalogue ? { catalogue: options.catalogue } : {}),
    ...(options.featureFailures ? { featureFailures: options.featureFailures } : {}),
  });
  for (const event of options.events) {
    out.push(...mapper.handle(event));
  }
  out.push(...mapper.finish({ timestamp: options.finishAt ?? last + 1, success: options.success ?? true }));
  return out;
}

/**
 * Compares `envelopes` with `golden/<name>.ndjson`. Run vitest with `-u` to write or update the
 * file, then review the diff. A missing file fails the run on CI.
 */
export async function expectGolden(name: string, envelopes: readonly Envelope[]): Promise<void> {
  const actual = envelopes.map(serializeEnvelope).join("");
  await expect(actual).toMatchFileSnapshot(join(here, "golden", `${name}.ndjson`));
}

/** The envelope kinds in order, for readable assertions on structure. */
export function kindsOf(envelopes: readonly Envelope[]): string[] {
  return envelopes.map((envelope) => Object.keys(envelope)[0] ?? "empty");
}
