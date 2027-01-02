import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

import { COMPILE_TIMEOUT_MS } from "../../../../shared-configs/test-timeouts";

/**
 * The type claims of the UI layer: every file in `type-tests/` is compiled against the package's types, and a
 * `// @ts-expect-error` that stops being an error is itself an error (TS2578).
 */
const typeTests = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "type-tests");

vi.setConfig({ testTimeout: COMPILE_TIMEOUT_MS });

describe("the UI layer's type claims", () => {
  it("compile, and every @ts-expect-error is a real error", () => {
    const config = ts.readConfigFile(join(typeTests, "tsconfig.json"), ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, typeTests);
    expect(parsed.fileNames.filter((file) => /t\d\d-/.test(file))).toHaveLength(3);
    const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
    const diagnostics = ts.getPreEmitDiagnostics(program).map((diagnostic) => {
      const line = diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line ?? 0;
      return `${diagnostic.file?.fileName}:${line + 1} TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`;
    });
    expect(diagnostics).toEqual([]);
  });
});
