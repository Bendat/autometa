// A load's HTTP client at its end (D-228). Closing waits for the requests in flight; one its load abandoned when the
// grace ran out may never end, a response that streams on, so the wait is bounded. A worker's process exits straight
// after, which drops a connection still open. The command's process does not exit itself, so it drops its client
// instead: once the grace and the tear-down are over, what is still in flight was abandoned. (Destroying a client once
// it is closing would not drop it: undici leaves the connections it is draining open.)

/** How long a worker's client may take to close before the worker goes on without it. */
export const AGENT_CLOSE_MS = 500;

/** Closes `agent`, waiting at most `withinMs` for the requests it still has in flight. */
export async function closeAgent(agent: { close(): Promise<void> }, withinMs: number = AGENT_CLOSE_MS): Promise<void> {
  let bound: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<void>((resolve) => (bound = setTimeout(resolve, withinMs)));
  const closing = agent.close();
  // What closing says after the bound is not waited for.
  closing.catch(() => undefined);
  try {
    await Promise.race([closing, over]);
  } finally {
    clearTimeout(bound);
  }
}

/** Drops `agent` and every request it still has in flight, waiting at most `withinMs` for it to say so. */
export async function dropAgent(agent: { destroy(): Promise<void> }, withinMs: number = AGENT_CLOSE_MS): Promise<void> {
  let bound: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<void>((resolve) => (bound = setTimeout(resolve, withinMs)));
  const dropping = agent.destroy();
  dropping.catch(() => undefined);
  try {
    await Promise.race([dropping, over]);
  } finally {
    clearTimeout(bound);
  }
}
