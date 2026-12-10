import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Makes the workspace packages the kit's step files import resolvable from a scratch folder, without
 * a package dependency. `@autometa/suite-tree` depends (through the executor) on this package, so listing
 * it in package.json would make a cycle the build graph forbids; a link in the scratch folder does not.
 */
export const linkWorkspacePackages = (scratch: string, packages: readonly string[] = ["suite-tree"]): void => {
  const scope = join(scratch, "node_modules", "@autometa");
  mkdirSync(scope, { recursive: true });
  for (const name of packages) {
    const target = join(scope, name);
    if (!existsSync(target)) {
      symlinkSync(resolve(__dirname, "..", "..", "..", name), target, "junction");
    }
  }
};
