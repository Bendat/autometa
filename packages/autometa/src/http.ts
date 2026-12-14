// The whole HTTP surface of @autometa/http and of its runner entry, under one name. The root re-exports this module,
// so `import { HTTP, httpClient } from "@autometa/autometa"` and `from "@autometa/autometa/http"` are the same thing
// (D-139). `src/__tests__/http-exports.spec.ts` compares both against the packages, so neither can fall behind.
export * from "@autometa/http";
export * from "@autometa/http/runner";
