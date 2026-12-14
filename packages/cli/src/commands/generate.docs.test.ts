import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { generateOpenapi } from "./generate";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const docsDir = resolve(packageDir, "../../documentation/website/docs");
/** Windows can check files out with `\r\n`; the blocks are compared with `\n`. */
const guide = readFileSync(join(docsDir, "how-to/http-and-apis/openapi.md"), "utf8").replace(/\r\n/g, "\n");

/** The text of the fenced block that follows `marker`. */
const blockAfter = (text: string, marker: string): string => {
  const start = text.indexOf(marker);
  if (start === -1) throw new Error(`marker not found: ${marker}`);
  const open = text.indexOf("\n", start) + 1;
  return text.slice(open, text.indexOf("\n```", open) + 1);
};

describe("the guide's command example is the real thing", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    rmSync(join(packageDir, ".tmp-test-projects-docs"), { recursive: true, force: true });
    dir = undefined;
  });

  const project = (): string => {
    const base = join(packageDir, ".tmp-test-projects-docs");
    mkdirSync(base, { recursive: true });
    dir = mkdtempSync(join(base, "guide-"));
    mkdirSync(join(dir, "specs"));
    // The guide's own spec and config, as they are written there.
    writeFileSync(join(dir, "specs/cafe.yaml"), blockAfter(guide, '```yaml title="specs/cafe.yaml"'));
    writeFileSync(join(dir, "autometa.config.ts"), blockAfter(guide, '```ts title="autometa.config.ts"'));
    return dir;
  };

  it("generates, checks and reports drift as the guide says", async () => {
    const root = project();
    const first = await generateOpenapi({ cwd: root });
    expect(`${first.stdout.join("\n")}\n`).toBe(blockAfter(guide, "```text\ncafe: specs/cafe.yaml"));

    const clean = await generateOpenapi({ cwd: root, check: true });
    expect(clean.exitCode).toBe(0);
    expect(`${clean.stdout.join("\n")}\n`).toBe(blockAfter(guide, "```text\ncafe: src/generated/openapi/cafe is up to date"));

    writeFileSync(join(root, "specs/cafe.yaml"), readFileSync(join(root, "specs/cafe.yaml"), "utf8").replace("priceCents", "price"));
    const stale = await generateOpenapi({ cwd: root, check: true });
    expect(stale.exitCode).toBe(1);
    expect(`${stale.stderr.join("\n")}\n`).toBe(blockAfter(guide, "```text\nAM4410 src/generated"));
  });

  it("keeps the command lines in the guide", () => {
    expect(guide).toContain("pnpm exec autometa generate openapi\n");
    expect(guide).toContain("pnpm exec autometa generate openapi --check\n");
  });
});
