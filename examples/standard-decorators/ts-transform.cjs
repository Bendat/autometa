// Jest runs TypeScript through the compiler's own transpiler: no type checking, no extra package.
const ts = require("typescript");

module.exports = {
  process(source, path) {
    const out = ts.transpileModule(source, {
      fileName: path,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    });
    return { code: out.outputText };
  },
};
