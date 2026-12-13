import { describe, expect, it } from "vitest";

import { replaceFile } from "./replace-file.js";

const failing = (code: string) => Object.assign(new Error(`${code}: the file is open`), { code });

describe("replaceFile", () => {
  it("retries a rename Windows refuses while another process has the file open", async () => {
    const calls: string[] = [];
    let refusals = 2;
    await replaceFile("a.tmp", "a", {
      rename: async (from, to) => {
        calls.push(`${from}->${to}`);
        if (refusals-- > 0) {
          throw failing("EPERM");
        }
      },
    });
    expect(calls).toEqual(["a.tmp->a", "a.tmp->a", "a.tmp->a"]);
  });

  it("throws any other error at once", async () => {
    let calls = 0;
    await expect(
      replaceFile("a.tmp", "a", {
        rename: async () => {
          calls += 1;
          throw failing("ENOENT");
        },
      })
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(calls).toBe(1);
  });

  it("gives up on a file that stays busy, with the last error", async () => {
    await expect(
      replaceFile("a.tmp", "a", {
        forMs: 30,
        rename: async () => {
          throw failing("EBUSY");
        },
      })
    ).rejects.toMatchObject({ code: "EBUSY" });
  });
});
