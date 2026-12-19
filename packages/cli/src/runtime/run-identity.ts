import { RUN_ID_ENV, setRunIdentity, shareRunId, type RunIdentity } from "@autometa/env";

/**
 * Makes the identity of the run this command starts (U1): a new run id, or the one `AUTOMETA_RUN_ID` names, and worker `0`
 * for this process. It is set before anything else starts, so the Messages stream, the workers and a native runner's
 * processes all name the run the same way. The workers are given the id in their environment as they are forked, and a
 * native runner in the environment it is started with.
 *
 * @throws DiagnosticError AM2537 (exit code 2) when `AUTOMETA_RUN_ID` is set to something that is not a run id.
 */
export function beginRunIdentity(env: Readonly<Record<string, string | undefined>> = process.env): RunIdentity {
  // Only the id is taken from the environment: this process is the command, worker 0, whatever host it was started under.
  const id = shareRunId({ [RUN_ID_ENV]: env[RUN_ID_ENV] });
  const identity: RunIdentity = { id, worker: 0 };
  setRunIdentity(identity);
  return identity;
}
