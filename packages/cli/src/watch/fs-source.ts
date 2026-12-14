import { watch } from "node:fs";

/**
 * Watches a folder and everything below it with `fs.watch` (recursive; Node 22.19 has it on every platform, so there is no watcher
 * dependency). `onChange` gets the path of each file the system reports, from `root`. It throws when the folder cannot be watched.
 */
export function watchFolder(
  root: string,
  onChange: (file: string) => void,
  onError: (error: Error) => void
): { close(): void } {
  const watcher = watch(root, { recursive: true, persistent: true }, (_event, name) => {
    if (name !== null && name.length > 0) {
      onChange(name.toString());
    }
  });
  watcher.on("error", onError);
  return watcher;
}
