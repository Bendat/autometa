import { clearSecrets, redact, registerSecrets } from "@autometa/env";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TemplateRuntimeContext } from "../templates";

type Templates = typeof import("../templates");

const ctxWith = (overrides: Partial<TemplateRuntimeContext> = {}): TemplateRuntimeContext => ({
  args: {},
  hasTable: false,
  hasDocString: false,
  env: {},
  stepLabel: "I send a message",
  getResponse: () => undefined,
  ...overrides,
});

/** A second copy of the module, as an ESM and a CJS copy of the package are in one process: its own module state. */
async function twoCopies(): Promise<{ readonly first: Templates; readonly second: Templates }> {
  vi.resetModules();
  const first = await import("../templates");
  vi.resetModules();
  const second = await import("../templates");
  expect(second).not.toBe(first);
  return { first, second };
}

afterEach(() => {
  clearSecrets();
});

describe("a value derived from a secret is known to every copy of the package", () => {
  it("masks, in a second copy, bytes that the first copy made from a secret", async () => {
    registerSecrets({ CAFE_TOKEN: "secret-cafe-123" });
    const { first, second } = await twoCopies();
    const env = { CAFE_TOKEN: "secret-cafe-123" };

    const bytes = first.resolveTemplate("#(gzip(env.CAFE_TOKEN))", ctxWith({ env }));
    expect(ArrayBuffer.isView(bytes)).toBe(true);

    const encoded = second.resolveTemplate("#(base64(zipped))", ctxWith({ args: { zipped: bytes } })) as string;
    expect(redact(encoded)).not.toBe(encoded);
  });

  it("masks, in a second copy, an object that the first copy made from a secret", async () => {
    registerSecrets({ CAFE_TOKEN: "secret-cafe-123" });
    const { first, second } = await twoCopies();
    const env = { CAFE_TOKEN: "secret-cafe-123" };
    const box = (value: unknown) => ({ token: [...String(value)].reverse().join("") });

    const boxed = first.resolveTemplate("#(box(env.CAFE_TOKEN))", ctxWith({ env, functions: { box } }));
    // A later call may make the object into text under its own, different shape.
    const wrapped = second.resolveTemplate("#(json(boxed))", ctxWith({ args: { boxed } })) as string;
    expect(redact(wrapped)).not.toContain("321-efac-terces");
    const copy = second.resolveTemplate("#(base64(json(pick(boxed))))", ctxWith({ args: { boxed }, functions: { pick: (value: { token: string }) => ({ again: `${value.token}!` }) } })) as string;
    expect(redact(copy)).not.toBe(copy);
  });
});
