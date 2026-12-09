import type { EnvPool } from "./resolve";
import { registerSecrets } from "./redact";

const SECRET_NAME_PARTS = ["SECRET", "TOKEN", "PASSWORD", "PASSWD", "API_KEY", "APIKEY", "PRIVATE_KEY", "CREDENTIAL"];

/** Values an environment flag or setting takes; masking them would corrupt the output around them. */
const FLAG_WORDS = new Set(["true", "false", "yes", "no", "on", "off", "null", "undefined", "none"]);

/** The shortest process environment value treated as a secret by name. Shorter values are settings, not tokens. */
export const MIN_ENV_SECRET_LENGTH = 8;

const looksLikeSetting = (value: string): boolean => {
  const trimmed = value.trim();
  if (trimmed.length < MIN_ENV_SECRET_LENGTH) {
    return true;
  }
  if (FLAG_WORDS.has(trimmed.toLowerCase())) {
    return true;
  }
  // A plain number such as a time-to-live or a port.
  return Number.isFinite(Number(trimmed));
};

/**
 * The environment variables that look like secrets, by name: `{ SERVICE_TOKEN: "..." }`. A name counts when it contains
 * `SECRET`, `TOKEN`, `PASSWORD`, `PASSWD`, `API_KEY`, `APIKEY`, `PRIVATE_KEY` or `CREDENTIAL`. The value is skipped when
 * it is shorter than eight characters, a boolean word or a plain number: `TOKEN_TTL=3600` or `API_KEY_ROTATION=true`
 * are settings, and masking "3600" or "true" would corrupt every line that contains them. Skipped values are never
 * reported: a name-based guess is not a declaration.
 */
export const secretsFromEnvironment = (env: Readonly<Record<string, string | undefined>>): Record<string, string> => {
  const secrets: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || looksLikeSetting(value)) {
      continue;
    }
    const upper = name.toUpperCase();
    if (SECRET_NAME_PARTS.some((part) => upper.includes(part))) {
      secrets[name] = value;
    }
  }
  return secrets;
};

/**
 * Registers the process environment's secret-looking variables with the redactor (D-55 item 5, D-96 item 1). It runs
 * at the start of every run, in the main process and in every worker, whatever `--format` is, so an error or a log
 * line is masked on the console as well as in the Messages stream. It is idempotent.
 */
export const registerEnvironmentSecrets = (env: Readonly<Record<string, string | undefined>> = process.env): void => {
  registerSecrets(secretsFromEnvironment(env));
};

/** The shape of an entry in `reporting.redact`: an environment variable name, never a value. */
export const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Registers the values of the named environment variables with the redactor, each under its own name, so a value shows
 * as `‹NAME›` (D-96 item 3, `reporting.redact`). A name that is not set, or is empty, is ignored silently. A value under
 * the floor is named in the AM2530 warning, as a declared secret is. A name that is not a variable name is refused by
 * throwing, and the message never repeats the entry: it may be a value someone pasted into config by mistake.
 * `env` is a record of values; a run passes the pool it resolved (see {@link registerPoolSecrets}).
 */
export const registerNamedSecrets = (
  names: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env
): void => {
  const secrets: Record<string, string> = {};
  for (const name of new Set(names)) {
    if (!ENV_NAME_PATTERN.test(name)) {
      throw new TypeError(
        "reporting.redact takes environment variable names (letters, digits and underscores, such as CAFE_RELAY_ADDRESS), not values. The entry is not shown."
      );
    }
    const value = env[name];
    if (value !== undefined) {
      secrets[name] = value;
    }
  }
  registerSecrets(secrets);
};

/**
 * Registers the named variables' values as the run's environment pool gives them: the `.env` layers and the process
 * environment, with the same precedence the run's `env` uses, so a value that is set only in a file is masked too.
 */
export const registerPoolSecrets = (names: readonly string[], pool: Pick<EnvPool, "get">): void => {
  const values: Record<string, string | undefined> = {};
  for (const name of names) {
    values[name] = pool.get(name)?.value;
  }
  registerNamedSecrets(names, values);
};
