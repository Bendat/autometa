import type { WatchKey } from "./supervisor";

/** The key a character stands for, in a terminal in raw mode. */
export function keyOf(character: string): WatchKey | undefined {
  switch (character) {
    case "a":
    case "A":
      return "a";
    case "f":
    case "F":
      return "f";
    case "q":
    case "Q":
      return "q";
    case "\r":
    case "\n":
      return "enter";
    // Raw mode turns Ctrl-C into this character; no signal is sent.
    case "\u0003":
      return "interrupt";
    default:
      return undefined;
  }
}

/**
 * The keyboard, when `stdin` is a terminal: raw mode, one key at a time. `undefined` when it is not, so a watch under CI or a pipe
 * has changes and no keys. Listening is undone by the function `on` returns.
 */
export function terminalKeys(
  stdin: NodeJS.ReadStream = process.stdin
): { on(handler: (key: WatchKey) => void): () => void } | undefined {
  if (stdin.isTTY !== true || typeof stdin.setRawMode !== "function") {
    return undefined;
  }
  return {
    on(handler) {
      const listener = (chunk: Buffer | string): void => {
        for (const character of chunk.toString("utf8")) {
          const key = keyOf(character);
          if (key !== undefined) {
            handler(key);
          }
        }
      };
      stdin.setRawMode(true);
      stdin.on("data", listener);
      stdin.resume();
      return () => {
        stdin.off("data", listener);
        stdin.setRawMode(false);
        stdin.pause();
      };
    },
  };
}
