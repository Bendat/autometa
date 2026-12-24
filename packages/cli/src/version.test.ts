import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resetEventBus } from "@autometa/events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createCliProgram } from "./index";
import { startMessagesOutput } from "./utils/messages-output";
import { cliVersion, installedRelease } from "./version";

/** The release is `@autometa/autometa`'s version; the CLI's own package version can differ from it. */
describe("the installed release", () => {
  let dir = "";

  const install = (version: string): void => {
    const folder = join(dir, "node_modules", "@autometa", "autometa");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "@autometa/autometa", version }), "utf8");
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-release-"));
    resetEventBus();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetEventBus();
    rmSync(dir, { recursive: true, force: true });
  });

  const stream = (): { meta?: { implementation?: unknown }; record?: unknown } => {
    const output = startMessagesOutput({
      spec: { path: "run.ndjson" },
      cwd: dir,
      projectRoot: dir,
      features: [],
      catalogue: { steps: [], hooks: [] },
      environment: "default",
    });
    output?.finish({ success: true });
    const envelopes = readFileSync(join(dir, "run.ndjson"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { meta?: { implementation?: unknown }; attachment?: { body: string } });
    const body = envelopes.find((envelope) => envelope.attachment)?.attachment?.body;
    return { meta: envelopes.find((envelope) => envelope.meta)?.meta, record: body && (JSON.parse(body) as unknown) };
  };

  it("is read from the project's installed package, looking up from a folder inside it", () => {
    install("9.8.7");
    mkdirSync(join(dir, "packages", "shop"), { recursive: true });

    expect(installedRelease(join(dir, "packages", "shop"))).toBe("9.8.7");
  });

  it("is named by the stream's meta, with the CLI's version in the run record", () => {
    install("9.8.7");

    const { meta, record } = stream();

    expect(meta?.implementation).toEqual({ name: "autometa", version: "9.8.7" });
    expect(record).toEqual({ version: 1, environment: "default", cli: cliVersion });
  });

  it("is the CLI's version, said once, in a project that does not install it", () => {
    const { meta, record } = stream();

    expect(installedRelease(dir)).toBeUndefined();
    expect(meta?.implementation).toEqual({ name: "autometa", version: cliVersion });
    expect(record).toEqual({ version: 1, environment: "default" });
  });

  it("is what --version prints", async () => {
    install("9.8.7");
    vi.spyOn(process, "cwd").mockReturnValue(dir);

    const program = await createCliProgram();

    expect(program.version()).toBe("9.8.7");
  });
});
