/**
 * Finds the `@autometa/*` packages that the code blocks of a docs page import. Pure: it takes a page's text and
 * returns the specifiers, so the rule in `doc-imports.spec.ts` can be tested on fixtures.
 *
 * A block is code when it is fenced with a JavaScript or TypeScript language, or with none. A block whose
 * title starts with `v0` shows code from the old line and is not read.
 */

export interface ImportedSpecifier {
  readonly specifier: string;
  readonly line: number;
}

const CODE_LANGUAGES = new Set(["", "ts", "tsx", "typescript", "js", "jsx", "javascript", "mjs", "cjs", "mts", "cts"]);

const IMPORT_FORMS: readonly RegExp[] = [
  /\bfrom\s*["'](@autometa\/[^"']+)["']/g,
  /\bimport\s*["'](@autometa\/[^"']+)["']/g,
  /\bimport\s*\(\s*["'](@autometa\/[^"']+)["']\s*\)/g,
  /\brequire\s*\(\s*["'](@autometa\/[^"']+)["']\s*\)/g,
];

export function importedSpecifiers(page: string): ImportedSpecifier[] {
  const found: ImportedSpecifier[] = [];
  let fence: { marker: string; read: boolean } | undefined;
  page.split(/\r?\n/).forEach((text, index) => {
    const opening = /^\s*(`{3,}|~{3,})\s*(\S*)(.*)$/.exec(text);
    if (opening) {
      if (!fence) {
        const language = (opening[2] ?? "").toLowerCase();
        const info = `${opening[2] ?? ""}${opening[3] ?? ""}`;
        fence = { marker: (opening[1] as string)[0] as string, read: CODE_LANGUAGES.has(language) && !/title="v0\b/.test(info) };
      } else if ((opening[1] as string).startsWith(fence.marker) && !opening[2]) {
        fence = undefined;
      }
      return;
    }
    if (!fence?.read) return;
    for (const form of IMPORT_FORMS) {
      for (const match of text.matchAll(form)) found.push({ specifier: match[1] as string, line: index + 1 });
    }
  });
  return found;
}
