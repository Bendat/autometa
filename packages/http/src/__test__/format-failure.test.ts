import { describe, expect, it, vi } from "vitest";
import {
  collectVisibleMatchers,
  formatEnsureFailureDetail,
  formatMappedCheckFailure,
  MappedCheckError,
  reportCheckFailure,
  type FormatFailureOptions,
} from "../steps/format-failure";

const failure = (response: Record<string, unknown>, extra: Partial<FormatFailureOptions> = {}): FormatFailureOptions => ({
  phrase: "the menu",
  summary: "did not match",
  detail: "expected 200",
  response: { status: 418, headers: {}, ...response } as never,
  ...extra,
});

describe("what a failed mapped check shows", () => {
  it("is the phrase and the status when there is no request and no body", async () => {
    await expect(formatMappedCheckFailure(failure({ data: "" }))).resolves.toBe(
      ["response 'the menu' did not match", "expected 200", "", "'the menu'", "  ← 418"].join("\n")
    );
  });

  it("counts the bytes of a request body that is not text", async () => {
    const request = { fullUrl: "http://cafe.test/menu", data: new Uint8Array([0xff, 0xfe, 0xfd]) };
    const shown = await formatMappedCheckFailure(failure({ request }));

    expect(shown).toContain("  → GET http://cafe.test/menu");
    expect(shown).toContain("    (3 bytes that are not text)");
  });

  it("shows a response body of bytes as a size and its type", async () => {
    const shown = await formatMappedCheckFailure(
      failure({ data: new Uint8Array([1, 2, 3, 4]), headers: { "content-type": "image/png" } })
    );

    expect(shown).toContain("4 bytes");
    expect(shown).toContain("image/png");
  });

  it("shows a value that has no JSON form as text", async () => {
    await expect(formatMappedCheckFailure(failure({ data: 10n }))).resolves.toContain("    10");
  });

  it("cuts a long body and says how much it left out", async () => {
    await expect(formatMappedCheckFailure(failure({ data: "a".repeat(1005) }))).resolves.toContain(
      `${"a".repeat(1000)}… (5 more characters)`
    );
  });

  it("states a thrown value that is not an error", () => {
    expect(formatEnsureFailureDetail("no such cup")).toBe("no such cup");
  });

  it("has no matchers outside a step", () => {
    expect(collectVisibleMatchers(undefined)).toEqual({});
  });

  it("is given to the step's own fail where there is one, and thrown where there is not", async () => {
    const fail = vi.fn();
    await reportCheckFailure({ fail } as never, failure({}));
    expect(fail).toHaveBeenCalledWith(expect.stringContaining("response 'the menu' did not match"));

    const thrown = reportCheckFailure(undefined, failure({}));
    await expect(thrown).rejects.toBeInstanceOf(MappedCheckError);
    await expect(thrown).rejects.toMatchObject({ actual: 418 });
  });
});
