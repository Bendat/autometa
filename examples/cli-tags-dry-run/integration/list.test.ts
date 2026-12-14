/**
 * Playbook: listing groups and modules to build CI job matrices.
 *
 * `autometa list` loads the project the way `autometa run` does, so the groups and modules it
 * prints are the ones `autometa run -g/-m` accepts. `--json` gives a stable, versioned document;
 * `--format github-matrix` gives a ready-made `strategy.matrix`.
 */
import { describe, expect, it } from "vitest";

import { autometa } from "./support/autometa-cli";

const CONFIG = ["-c", "configs/autometa.groups.config.ts"] as const;

interface ListedJson {
  schema: string;
  profile: string;
  tags: string | null;
  groups?: Array<{ name: string; modules: string[]; features: number; scenarios: number; empty: boolean; args: string[] }>;
  modules?: Array<{ id: string; group: string; module: string; scenarios: number; empty: boolean; command: string }>;
  root: { features: number; scenarios: number; empty: boolean };
}

const json = async (...args: string[]): Promise<ListedJson> => {
  const run = await autometa(["list", ...CONFIG, "--json", ...args]);
  expect(run.exitCode, run.output).toBe(0);
  return JSON.parse(run.output) as ListedJson;
};

describe("autometa list", () => {
  it("prints groups and modules as text", async () => {
    const run = await autometa(["list", ...CONFIG, "--groups", "--modules"]);

    expect(run.exitCode, run.output).toBe(0);
    expect(run.output).toContain("  api  2 features, 3 scenarios");
    expect(run.output).toContain("  api/countries  1 feature, 2 scenarios");
    expect(run.output).toContain("  web/checkout  1 feature, 1 scenario");
  });

  it("--json is a versioned document with groups sorted by name", async () => {
    const listing = await json();

    expect(listing.schema).toBe("autometa.list/v1");
    expect(listing.profile).toBe("default");
    expect(listing.tags).toBeNull();
    expect(listing.groups?.map((group) => group.name)).toEqual(["api", "back-office", "web"]);
    expect(listing.groups?.find((group) => group.name === "api")?.modules).toEqual(["cities", "countries"]);
    expect(listing.modules?.map((module) => module.id)).toEqual([
      "api/cities",
      "api/countries",
      "back-office/users",
      "web/checkout",
    ]);
  });

  it("--groups leaves the modules array out of the document", async () => {
    const listing = await json("--groups");

    expect(listing).toHaveProperty("groups");
    expect(listing).not.toHaveProperty("modules");
  });

  it("prints the same bytes on every run", async () => {
    const first = await autometa(["list", ...CONFIG, "--json"]);
    const second = await autometa(["list", ...CONFIG, "--json"]);

    expect(second.output).toBe(first.output);
  });

  it("gives the run arguments for each group and module", async () => {
    const listing = await json();

    expect(listing.groups?.find((group) => group.name === "api")?.args).toEqual([...CONFIG, "-g", "api"]);
    expect(listing.modules?.find((module) => module.id === "api/cities")?.command).toBe(
      "autometa run -c configs/autometa.groups.config.ts -g api -m api/cities"
    );
  });

  it("counts only the scenarios the tags keep, and marks the rest empty", async () => {
    const listing = await json("-t", "@smoke");

    expect(listing.tags).toBe("@smoke");
    expect(listing.groups?.find((group) => group.name === "back-office")).toMatchObject({ scenarios: 0, empty: true });
    expect(listing.groups?.find((group) => group.name === "api")).toMatchObject({ scenarios: 1, empty: false });
  });

  it("uses the profile from -e and repeats it in the run arguments", async () => {
    const listing = await json("-e", "smoke");

    expect(listing.profile).toBe("smoke");
    expect(listing.tags).toBe("@smoke");
    expect(listing.groups?.find((group) => group.name === "web")?.args).toEqual([...CONFIG, "-e", "smoke", "-g", "web"]);
  });

  it("narrows the listing with -g and -m", async () => {
    const byGroup = await json("-g", "web");
    expect(byGroup.groups?.map((group) => group.name)).toEqual(["web"]);

    const byModule = await json("-m", "api/cities");
    expect(byModule.groups?.map((group) => group.name)).toEqual(["api"]);
    expect(byModule.modules?.map((module) => module.id)).toEqual(["api/cities"]);
  });

  describe("tags from the environment", () => {
    it("AUTOMETA_TAGS filters the listing, and is not repeated in the run arguments", async () => {
      const run = await autometa(["list", ...CONFIG, "--json"], { env: { AUTOMETA_TAGS: "@smoke" } });

      expect(run.exitCode, run.output).toBe(0);
      const listing = JSON.parse(run.output) as ListedJson;
      expect(listing.tags).toBe("@smoke");
      expect(listing.groups?.find((group) => group.name === "back-office")?.empty).toBe(true);
      expect(listing.groups?.find((group) => group.name === "api")?.args).toEqual([...CONFIG, "-g", "api"]);
    });

    it("AUTOMETA_TAGS leaves empty groups out of the matrix and its args", async () => {
      const run = await autometa(["list", ...CONFIG, "--format", "github-matrix"], { env: { AUTOMETA_TAGS: "@smoke" } });

      const matrix = JSON.parse(run.output) as { include: Array<{ group: string; args: string }> };
      expect(matrix.include.map((job) => job.group)).toEqual(["api", "web"]);
      expect(matrix.include.every((job) => !job.args.includes("-t") && !job.args.includes("@smoke"))).toBe(true);
    });

    it("CUCUMBER_FILTER_TAGS applies when AUTOMETA_TAGS is not set", async () => {
      const run = await autometa(["list", ...CONFIG, "--json"], { env: { CUCUMBER_FILTER_TAGS: "@smoke" } });

      expect((JSON.parse(run.output) as ListedJson).tags).toBe("@smoke");
    });

    it("AUTOMETA_TAGS wins over CUCUMBER_FILTER_TAGS, and -t wins over both", async () => {
      const env = { AUTOMETA_TAGS: "@smoke", CUCUMBER_FILTER_TAGS: "@slow" };
      const fromEnv = await autometa(["list", ...CONFIG, "--json"], { env });
      expect((JSON.parse(fromEnv.output) as ListedJson).tags).toBe("@smoke");

      const flagged = await autometa(["list", ...CONFIG, "--json", "-t", "@slow"], { env });
      expect((JSON.parse(flagged.output) as ListedJson).tags).toBe("@slow");
    });

    it("fails with AM1206 naming the variable when its expression does not parse", async () => {
      const run = await autometa(["list", ...CONFIG], { env: { AUTOMETA_TAGS: "@a @b" } });

      expect(run.exitCode).toBe(2);
      expect(run.output).toContain("AM1206");
      expect(run.output).toContain("(from AUTOMETA_TAGS)");
    });

    it("names CUCUMBER_FILTER_TAGS when that is the source", async () => {
      const run = await autometa(["list", ...CONFIG], { env: { CUCUMBER_FILTER_TAGS: "(@a or @b" } });

      expect(run.exitCode).toBe(2);
      expect(run.output).toContain("(from CUCUMBER_FILTER_TAGS)");
    });
  });

  describe("--format github-matrix", () => {
    it("makes one job per group", async () => {
      const run = await autometa(["list", ...CONFIG, "--format", "github-matrix"]);

      expect(run.exitCode, run.output).toBe(0);
      const matrix = JSON.parse(run.output) as { include: Array<{ name: string; group: string; args: string }> };
      expect(matrix.include.map((job) => job.group)).toEqual(["api", "back-office", "web"]);
      expect(matrix.include[0]?.args).toBe("-c configs/autometa.groups.config.ts -g api");
    });

    it("makes one job per module with --by module", async () => {
      const run = await autometa(["list", ...CONFIG, "--format", "github-matrix", "--by", "module"]);

      const matrix = JSON.parse(run.output) as { include: Array<{ module: string; args: string }> };
      expect(matrix.include.map((job) => job.module)).toEqual([
        "api/cities",
        "api/countries",
        "back-office/users",
        "web/checkout",
      ]);
      expect(matrix.include[1]?.args).toBe("-c configs/autometa.groups.config.ts -g api -m api/countries");
    });

    it("leaves out groups the tags leave empty, so no job runs nothing", async () => {
      const run = await autometa(["list", ...CONFIG, "--format", "github-matrix", "-t", "@smoke"]);

      const matrix = JSON.parse(run.output) as { include: Array<{ group: string }> };
      expect(matrix.include.map((job) => job.group)).toEqual(["api", "web"]);
    });
  });

  describe("errors", () => {
    it("fails with AM1201 and exit code 2 for an unknown group", async () => {
      const run = await autometa(["list", ...CONFIG, "-g", "billing"]);

      expect(run.exitCode).toBe(2);
      expect(run.output).toContain('AM1201 error: Unknown group "billing" in -g.');
    });

    it("fails with AM1202 and exit code 2 for an unknown module", async () => {
      const run = await autometa(["list", ...CONFIG, "-m", "orders"]);

      expect(run.exitCode).toBe(2);
      expect(run.output).toContain('AM1202 error: Unknown module "orders" in -m.');
    });

    it("fails with AM1206 and exit code 2 for a tag expression that does not parse", async () => {
      const run = await autometa(["list", ...CONFIG, "-t", "@a @b"]);

      expect(run.exitCode).toBe(2);
      expect(run.output).toContain("AM1206");
    });

    it("fails with AM1001 and exit code 2 when the config named with -c is missing", async () => {
      const run = await autometa(["list", "-c", "configs/missing.config.ts"]);

      expect(run.exitCode).toBe(2);
      expect(run.output).toContain("AM1001");
    });

    it("makes one job per feature file with --by feature", async () => {
      const run = await autometa(["list", ...CONFIG, "--format", "github-matrix", "--by", "feature"]);

      expect(run.exitCode, run.output).toBe(0);
      const matrix = JSON.parse(run.output) as { include: Array<{ feature: string; scenarios: number; args: string }> };
      expect(matrix.include.map((job) => job.feature)).toContain("configs/groups/api/countries/.features/countries.feature");
      expect(matrix.include.every((job) => job.args.endsWith(job.feature))).toBe(true);
    });

    it("splits the features into balanced shards with --shards, keeping every scenario once", async () => {
      const whole = await json("--shards", "1");
      const run = await autometa(["list", ...CONFIG, "--format", "github-matrix", "--shards", "2"]);

      expect(run.exitCode, run.output).toBe(0);
      const matrix = JSON.parse(run.output) as { include: Array<{ name: string; shard: number; shards: number; scenarios: number; args: string }> };
      expect(matrix.include.map((job) => job.name)).toEqual(["shard 1/2", "shard 2/2"]);
      const total = matrix.include.reduce((sum, job) => sum + job.scenarios, 0);
      expect(total).toBe((whole as unknown as { shards: Array<{ scenarios: number }> }).shards[0]?.scenarios);
      expect(matrix.include[0]?.args.startsWith("-c configs/autometa.groups.config.ts ")).toBe(true);
    });

    it("rejects a bad --shards value with AM1016", async () => {
      const run = await autometa(["list", ...CONFIG, "--shards", "0"]);

      expect(run.exitCode).toBe(2);
      expect(run.output).toContain("AM1016 error: Invalid --shards");
    });

    it("rejects --by without a matrix as a usage error", async () => {
      const run = await autometa(["list", ...CONFIG, "--by", "module"]);

      expect(run.exitCode).toBe(2);
      expect(run.output).toContain("AM1016 error: --by group and --by module only apply to --format github-matrix");
    });
  });
});
