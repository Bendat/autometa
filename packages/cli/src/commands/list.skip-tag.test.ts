import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { formatListingText } from "../listing/listing";
import { listProject } from "./list";

/** `autometa list` leaves out what `test.skipTag` skips: a job must not be made for, or balanced by, what will not run. */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "list-skip-tag");

const config = (test: string): string => `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features", "groups"], steps: [] },
    modules: { stepScoping: "scoped", groups: { orders: { root: "groups/orders" }, billing: { root: "groups/billing" } } },${test}
  },
});
`;

const files: Record<string, string> = {
  "autometa.config.ts": config(""),
  "broken.config.ts": config(`\n    test: { skipTag: "@broken" },`),
  "off.config.ts": config(`\n    test: { skipTag: "" },`),
  "groups/orders/place.feature": `Feature: Place

  Scenario: placed
    Given a step

  @skip
  Scenario: not yet
    Given a step

  Scenario Outline: paid with <method>
    Given a step

    Examples:
      | method |
      | card   |

    @skip
    Examples:
      | method  |
      | voucher |

  @skip
  Scenario Outline: refunded as <method>
    Given a step

    Examples:
      | method |
      | cash   |
`,
  "groups/billing/invoice.feature": `@skip
Feature: Invoice

  Scenario: sent
    Given a step
`,
};

let base: string;
let root: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
  root = join(base, "project");
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const list = (options: Parameters<typeof listProject>[0] = {}) => listProject({ cwd: root, env: {}, ...options });

describe("autometa list and test.skipTag", () => {
  it("leaves @skip scenarios out of the counts, and says how many once", async () => {
    const { listing } = await list({ includeGroups: true, includeFeatures: true });

    expect(listing.skipped).toEqual({ skipTag: "@skip", scenarios: 3 });
    expect(listing.groups?.map((group) => [group.name, group.scenarios, group.empty])).toEqual([
      ["billing", 0, true],
      ["orders", 2, false],
    ]);
    expect(listing.features?.map((feature) => [feature.path, feature.scenarios])).toEqual([["groups/orders/place.feature", 2]]);
    const text = formatListingText(listing);
    expect(text.match(/3 scenarios left out: test\.skipTag "@skip" skips them/gu)).toHaveLength(1);
  });

  it("makes no shard for a feature that is all skipped, and does not weigh a skipped outline", async () => {
    const { listing } = await list({ shards: 4 });

    expect(listing.shards?.map((shard) => [shard.features, shard.scenarios])).toEqual([[["groups/orders/place.feature"], 2]]);
  });

  it("follows the config's own skipTag", async () => {
    const { listing } = await list({ configPath: "broken.config.ts", includeGroups: true });

    expect(listing.skipped).toBeUndefined();
    expect(listing.groups?.map((group) => group.scenarios)).toEqual([1, 4]);
  });

  it("leaves nothing out when skipTag is turned off", async () => {
    const { listing } = await list({ configPath: "off.config.ts", includeGroups: true });

    expect(listing.skipped).toBeUndefined();
    expect(formatListingText(listing)).not.toContain("left out");
  });

  it("still leaves them out when the tags select them, as a run still skips them", async () => {
    const { listing } = await list({ tags: "@skip", includeGroups: true });

    // Four: the selection keeps only the voucher rows of "paid", so that outline is skipped whole too.
    expect(listing.skipped?.scenarios).toBe(4);
    expect(listing.groups?.every((group) => group.empty)).toBe(true);
  });
});
