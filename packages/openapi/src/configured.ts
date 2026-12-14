import { AM4411, SpecError } from "./errors";
import { loadSpec } from "./load";
import type { SpecHandle } from "./spec";

/** One spec as the `openapi.specs` config section writes it. */
export interface ConfiguredSpec {
  /** The spec file, relative to the project root. */
  readonly source: string;
  /** `"warn"` loads a spec that breaks the OpenAPI schema and reports the findings as warnings. */
  readonly validate?: "error" | "warn" | undefined;
}

/** The `openapi.specs` config section: each spec's name and where it is. */
export type ConfiguredSpecs = Readonly<Record<string, ConfiguredSpec>>;

/**
 * The names of the configured specs a command or a client asks for. With no `only`, every configured name. A name the config
 * does not have, or a config with no specs, throws a `SpecError` with `AM4411`, naming what is configured.
 *
 * This is the one place a spec name is resolved against the config: `autometa generate openapi`, `autometa coverage openapi`
 * and an HTTP client given `spec: "name"` all go through it, so they agree on what a name means.
 */
export const selectConfiguredSpecs = (specs: ConfiguredSpecs, only: readonly string[] = []): string[] => {
  const known = Object.keys(specs);
  if (known.length === 0) {
    throw new SpecError([
      {
        code: AM4411,
        severity: "error",
        message:
          'No OpenAPI specs are configured. Add `openapi: { specs: { cafe: { source: "specs/cafe.yaml" } } }` to the default config.',
      },
    ]);
  }
  const unknown = only.filter((name) => !known.includes(name));
  if (unknown.length > 0) {
    throw new SpecError([
      {
        code: AM4411,
        severity: "error",
        message: `No OpenAPI spec named ${unknown.map((name) => `"${name}"`).join(", ")} in the config. Configured: ${known.join(", ")}.`,
      },
    ]);
  }
  return only.length > 0 ? known.filter((name) => only.includes(name)) : known;
};

/**
 * Loads one configured spec: the file its `source` names, relative to the project `root`, under the name it has in the config
 * and with the `validate` setting it was given. An unknown name throws as {@link selectConfiguredSpecs} does.
 */
export const loadConfiguredSpec = async (specs: ConfiguredSpecs, name: string, root: string): Promise<SpecHandle> => {
  const [selected] = selectConfiguredSpecs(specs, [name]);
  const config = specs[selected as string] as ConfiguredSpec;
  return loadSpec(config.source, { name, cwd: root, ...(config.validate ? { validate: config.validate } : {}) });
};
