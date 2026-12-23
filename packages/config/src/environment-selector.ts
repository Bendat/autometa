/**
 * A detector for `byFactory`: returns an environment's name, or `undefined` to leave the choice to the next one.
 */
export type EnvironmentFactory = () => string | undefined;

const sanitize = (value: string | undefined | null) => {
  if (value == null) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
};

/**
 * What `environment(selector)` is given: the detectors that pick an environment when none is named.
 *
 * Detectors are tried in the order they were added, and the first to give a name that is not blank wins. With none,
 * or when every one comes up empty, the fallback applies: `"default"`, unless `defaultTo` changes it.
 */
export class EnvironmentSelector {
  private readonly detectors: EnvironmentFactory[] = [];
  private fallback = "default";

  /**
   * Adds a detector that always gives `name`, so no detector added after it is reached.
   *
   * @example
   * environment: (selector) => selector.byLiteral("ci")
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#choosing-an-environment
   */
  byLiteral(name: string): this {
    this.detectors.push(() => sanitize(name));
    return this;
  }

  /**
   * Adds a detector that reads the environment's name from a variable of `process.env`. An unset or blank variable
   * gives no name.
   *
   * @example
   * environment: (selector) => selector.byEnvironmentVariable("AUTOMETA_ENV")
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#choosing-an-environment
   */
  byEnvironmentVariable(variable: string): this {
    this.detectors.push(() => sanitize(process.env[variable]));
    return this;
  }

  /**
   * Adds a detector of your own: a function that returns a name, or `undefined` to pass.
   *
   * @example
   * environment: (selector) => selector.byFactory(() => (process.env["CI"] ? "ci" : undefined))
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#choosing-an-environment
   */
  byFactory(factory: EnvironmentFactory): this {
    this.detectors.push(() => sanitize(factory()));
    return this;
  }

  /**
   * Sets the name used when no detector gives one, in place of `"default"`. A blank name throws.
   *
   * @example
   * environment: (selector) => selector.byEnvironmentVariable("AUTOMETA_ENV").defaultTo("local")
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#choosing-an-environment
   */
  defaultTo(name: string): this {
    const sanitized = sanitize(name);
    if (!sanitized) {
      throw new Error("Default environment name must be a non-empty string");
    }
    this.fallback = sanitized;
    return this;
  }

  /**
   * Runs the detectors in order and returns the first name, else the fallback. `Config.resolve` calls it; a config has
   * no need to.
   *
   * @example
   * environment: (selector) => void selector.defaultTo("local").resolve()
   *
   * @see https://bendat.github.io/autometa/docs/reference/technical/configuration#choosing-an-environment
   */
  resolve(): string {
    for (const detector of this.detectors) {
      const detected = detector();
      if (detected) {
        return detected;
      }
    }
    return this.fallback;
  }
}
