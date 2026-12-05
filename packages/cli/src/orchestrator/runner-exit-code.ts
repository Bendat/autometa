import { constants as osConstants } from "node:os";

/**
 * The exit code to report for a native runner's `close` event.
 *
 * - A runner that exited on its own gives its code, unchanged (including `0`).
 * - A runner killed by a signal has no code, so it is reported the shell way: 128 plus the signal
 *   number (130 for SIGINT, 143 for SIGTERM, 137 for SIGKILL). Before this it was reported as success.
 * - A signal this platform does not know, or no code and no signal, gives 1.
 */
export function runnerExitCode(
  code: number | null,
  signal: NodeJS.Signals | string | null
): number {
  if (code !== null) {
    return code;
  }
  const signalNumber = signal ? (osConstants.signals as Record<string, number | undefined>)[signal] : undefined;
  return signalNumber !== undefined ? 128 + signalNumber : 1;
}
