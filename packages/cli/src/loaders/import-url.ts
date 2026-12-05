import { pathToFileURL } from "node:url";

/**
 * The `file:` URL to `import()` a file by.
 *
 * `pathToFileURL` writes `~` as `%7E`. Windows short names put a `~` in temp paths
 * (`C:\Users\RUNNER~1\AppData\Local\Temp`), and Vite's module runner, which serves `import()`
 * inside Vitest, looks the escaped path up without decoding it, so the file "does not exist".
 * `~` is unreserved in URLs (RFC 3986, section 2.3), so writing it plainly names the same file.
 */
export const importUrl = (filePath: string): string => pathToFileURL(filePath).href.replace(/%7E/gi, "~");
