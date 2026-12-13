import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const built = join(root, "dist", "app", "index.html");

const newest = (dir: string): number =>
  readdirSync(dir, { withFileTypes: true }).reduce((latest, entry) => {
    const path = join(dir, entry.name);
    return Math.max(
      latest,
      entry.isDirectory() ? newest(path) : statSync(path).mtimeMs
    );
  }, 0);

/** The render test needs the built app: build it when it is missing or older than its sources. */
export default function setup(): void {
  if (
    existsSync(built) &&
    statSync(built).mtimeMs >= newest(join(root, "src", "app"))
  ) {
    return;
  }
  execFileSync("pnpm", ["run", "build:app"], {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}
