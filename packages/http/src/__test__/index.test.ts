import { describe, expect, it } from "vitest";
import * as index from "../index";

describe("Index Exports", () => {
  it("exports expected members", () => {
    expect(index.HTTP).toBeDefined();
    expect(index.HTTPRequest).toBeDefined();
    expect(index.HTTPResponse).toBeDefined();
    expect(index.createFetchTransport).toBeDefined();
    expect(index.createLoggingPlugin).toBeDefined();
    expect(index.MetaConfig).toBeDefined();
    expect(index.SchemaMap).toBeDefined();
    expect(index.AnySchema).toBeDefined();
    expect(index.transformResponse).toBeDefined();
    expect(index.HTTPBodyError).toBeDefined();
  });

  it("does not export the axios transport: it is a recipe, not a shipped transport", () => {
    expect("createAxiosTransport" in index).toBe(false);
    expect("AxiosLike" in index).toBe(false);
  });
});
