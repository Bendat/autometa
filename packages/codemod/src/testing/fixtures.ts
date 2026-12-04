import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export interface Fixture {
  name: string;
  input: string;
  output: string;
  /** Expected leftovers as `{ code, line, column }`. */
  leftovers: { code: string; line: number; column: number }[];
}

/**
 * Loads `<case>.input.ts`, `<case>.output.ts` and `<case>.leftovers.json`
 * triples from a rule's `__fixtures__` directory.
 */
export function loadFixtures(directory: string): Fixture[] {
  const names = readdirSync(directory)
    .filter((file) => file.endsWith(".input.ts"))
    .map((file) => file.slice(0, -".input.ts".length))
    .sort();
  return names.map((name) => ({
    name,
    input: readFileSync(path.join(directory, `${name}.input.ts`), "utf8"),
    output: readFileSync(path.join(directory, `${name}.output.ts`), "utf8"),
    leftovers: JSON.parse(
      readFileSync(path.join(directory, `${name}.leftovers.json`), "utf8")
    ) as Fixture["leftovers"],
  }));
}
