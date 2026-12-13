import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

import { parseHTML } from "linkedom";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  ASSERTION_MEDIA_TYPE,
  HTTP_EXCHANGE_MEDIA_TYPE,
} from "./app/media-types.js";
import {
  DATA_MARKER,
  buildReport,
  checkAccent,
  jsonForScript,
  readCoverageDocs,
  readMessages,
  redactEnvelopes,
  renderReport,
} from "./build.js";
import type { BuildReportOptions } from "./build.js";
import type { ReportData } from "./model/types.js";
import {
  AM3401,
  AM3403,
  AM3404,
  AM3405,
  AM3406,
  ReportError,
} from "./errors.js";
import { fixtureEnvelopes, fixturePath } from "./__tests__/helpers.js";
import { REDACTED } from "./model/redact.js";
import type { Envelope } from "@cucumber/messages";
import {
  ASSERTION_MEDIA_TYPE as MESSAGES_ASSERTION,
  HTTP_EXCHANGE_MEDIA_TYPE as MESSAGES_HTTP,
} from "@autometa/messages";

const noop = (): undefined => undefined;

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "autometa-report-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("the media types the browser app repeats", () => {
  it("are the ones the Messages writer uses", () => {
    expect(HTTP_EXCHANGE_MEDIA_TYPE).toBe(MESSAGES_HTTP);
    expect(ASSERTION_MEDIA_TYPE).toBe(MESSAGES_ASSERTION);
  });
});

describe("renderReport", () => {
  it("puts the data where the marker is, and keeps `</script>` and `$&` in it harmless", () => {
    const html = renderReport(`<body>${DATA_MARKER}</body>`, {
      v: 1,
      config: {},
      run: { note: "</script><!-- $& $1" } as never,
    });
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).not.toContain("</script><!--");
    const json = /id="autometa-data">(.*)<\/script>/s.exec(html)?.[1] ?? "";
    expect(JSON.parse(json).run.note).toBe("</script><!-- $& $1");
  });

  it("escapes line separators", () => {
    expect(jsonForScript("a\u2028b\u2029c")).toBe('"a\\u2028b\\u2029c"');
  });

  it("says so when the app has no place for the data", () => {
    expect(() =>
      renderReport("<body></body>", { v: 1, config: {}, run: {} as never })
    ).toThrowError(/AM3402/);
  });
});

describe("readMessages", () => {
  it("fails with AM3401 for a file that is not there", async () => {
    await expect(
      readMessages(join(dir, "missing.ndjson"))
    ).rejects.toMatchObject({ code: AM3401 });
  });

  it("fails with AM3401 for a file that is not NDJSON", async () => {
    const { writeFile } = await import("node:fs/promises");
    const path = join(dir, "bad.ndjson");
    await writeFile(path, "this is not json\n");
    await expect(readMessages(path)).rejects.toBeInstanceOf(ReportError);
  });

  it("masks a secret-shaped value before it is parsed", async () => {
    const { writeFile } = await import("node:fs/promises");
    const path = join(dir, "secret.ndjson");
    await writeFile(
      path,
      JSON.stringify({
        attachment: {
          body: "Authorization: Bearer abcdefghijklmnop123",
          mediaType: "text/plain",
        },
      }) + "\n"
    );
    const [envelope] = await readMessages(path);
    expect(envelope?.attachment?.body).toContain(REDACTED);
    expect(envelope?.attachment?.body).not.toContain("abcdefghijklmnop123");
  });
});

describe("base64 attachments", () => {
  const secret = "Authorization: Bearer abcdefghijklmnop123";
  const encoded = Buffer.from(secret, "utf8").toString("base64");
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]).toString(
    "base64"
  );
  const envelope = (
    mediaType: string,
    body: string,
    contentEncoding = "BASE64"
  ): Envelope =>
    ({
      attachment: { body, contentEncoding, mediaType, fileName: "x" },
    } as unknown as Envelope);
  const bodyOf = (
    envelopes: readonly Envelope[],
    mediaType: string
  ): string => {
    const found = envelopes.find(
      (candidate) => candidate.attachment?.mediaType === mediaType
    );
    return found?.attachment?.body ?? "";
  };
  const decode = (body: string): string =>
    Buffer.from(body, "base64").toString("utf8");

  it("masks a secret inside a base64 text body, for envelopes and for a file", async () => {
    const envelopes = [
      envelope("text/plain", encoded),
      envelope(
        "application/json",
        Buffer.from(JSON.stringify({ h: secret })).toString("base64")
      ),
      envelope("application/problem+json", encoded),
      envelope("image/png", png),
    ];
    const file = join(dir, "b64.ndjson");
    await writeFile(
      file,
      envelopes.map((e) => JSON.stringify(e)).join("\n") + "\n"
    );
    for (const redacted of [
      await readMessages(file),
      redactEnvelopes(envelopes),
    ]) {
      expect(decode(bodyOf(redacted, "text/plain"))).not.toContain(
        "abcdefghijklmnop123"
      );
      expect(decode(bodyOf(redacted, "text/plain"))).toContain(REDACTED);
      expect(decode(bodyOf(redacted, "application/json"))).not.toContain(
        "abcdefghijklmnop123"
      );
      expect(decode(bodyOf(redacted, "application/problem+json"))).toContain(
        REDACTED
      );
      expect(bodyOf(redacted, "image/png")).toBe(png);
    }
    // And so the report file never holds the value, in either form.
    for (const messages of [file, envelopes] as const) {
      const out = join(dir, "b64-out.html");
      await buildReport({ messages, out });
      const written = await readFile(out, "utf8");
      expect(written).not.toContain(encoded);
      expect(written).not.toContain("abcdefghijklmnop123");
    }
  });

  it("redacts the envelopes it is given without changing the caller's", () => {
    const original = envelope("text/plain", encoded);
    const [redacted] = redactEnvelopes([original]);
    expect(original.attachment?.body).toBe(encoded);
    expect(decode(redacted?.attachment?.body ?? "")).toContain(REDACTED);
  });

  it("leaves an attachment written as text to the line redaction, and unknown encodings alone", () => {
    const [plain] = redactEnvelopes([
      envelope("text/plain", secret, "IDENTITY"),
    ]);
    expect(plain?.attachment?.body).toContain(REDACTED);
    const [odd] = redactEnvelopes([
      envelope("text/plain", "@@not base64@@", "BASE64"),
    ]);
    expect(odd?.attachment?.body).toBe("@@not base64@@");
  });
});

describe("buildReport", () => {
  it("writes one self-contained HTML file with the run in it", async () => {
    const out = join(dir, "nested", "all.html");
    const result = await buildReport({
      messages: fixturePath("all-features.ndjson"),
      out,
    });
    const html = await readFile(out, "utf8");
    expect(result.bytes).toBe(Buffer.byteLength(html));
    expect(result.run.scenarios).toHaveLength(14);
    expect(html).toContain('id="autometa-data"');
    // Self-contained: no stylesheet, script or image is fetched from anywhere.
    expect(html).not.toMatch(/<link[^>]+rel="stylesheet"/);
    const withoutData = html.replace(
      /<script type="application\/json"[^>]*>.*?<\/script>/s,
      ""
    );
    expect(withoutData).not.toMatch(/<script[^>]+src=/);
    expect(withoutData).not.toMatch(/(?:src|href)="https?:/);
  });

  it("takes the envelopes themselves, and the project as an object", async () => {
    const result = await buildReport({
      messages: fixtureEnvelopes("all-features.ndjson"),
      out: join(dir, "envelopes.html"),
      project: {
        nodes: [
          { id: "root", kind: "root", name: "root" },
          { id: "shop", kind: "group", name: "shop", parent: "root" },
        ],
        features: [{ uri: "features/orders.feature", node: "shop" }],
      },
    });
    expect(
      result.run.features.find(
        (feature) => feature.uri === "features/orders.feature"
      )?.node
    ).toBe("shop");
  });

  it("fails with AM3403 when the project file is neither a manifest nor a list", async () => {
    const { writeFile } = await import("node:fs/promises");
    const project = join(dir, "project.json");
    await writeFile(project, '{"hello":1}');
    await expect(
      buildReport({
        messages: fixturePath("all-features.ndjson"),
        out: join(dir, "x.html"),
        project,
      })
    ).rejects.toMatchObject({ code: AM3403 });
  });
});

const RUN = "api-coverage-run.ndjson";
const COVERAGE = "api-coverage.coverage.json";
const RICH = "api-coverage-rich.coverage.json";

/** The data block a built report carries. */
const dataOf = (html: string): ReportData =>
  JSON.parse(
    /id="autometa-data">(.*?)<\/script>/s.exec(html)?.[1] ?? "null"
  ) as ReportData;

describe("buildReport: coverage", () => {
  it("embeds the documents it is given, by path or as objects, and names each by its file", async () => {
    const out = join(dir, "cov.html");
    await buildReport({
      messages: fixturePath(RUN),
      out,
      coverage: [
        fixturePath(COVERAGE),
        JSON.parse(await readFile(fixturePath(RICH), "utf8")) as object,
      ],
    });
    const { coverage } = dataOf(await readFile(out, "utf8"));
    expect(coverage?.map((doc) => doc.file)).toEqual([
      COVERAGE,
      "coverage document 2",
    ]);
    expect(coverage?.[0]?.measures.operations.covered).toBe(3);
    expect(coverage?.[1]?.findings.map((f) => f.kind)).toContain("ambiguous");
  });

  it("has no coverage at all when none is given, or when the list is empty", async () => {
    for (const coverage of [undefined, []]) {
      const out = join(dir, "no-cov.html");
      await buildReport({ messages: fixturePath(RUN), out, coverage });
      expect(dataOf(await readFile(out, "utf8"))).not.toHaveProperty(
        "coverage"
      );
    }
  });

  it("fails with AM3404 for a file that is not there, not JSON, or not a coverage document", async () => {
    const notJson = join(dir, "not-json.coverage.json");
    const notCoverage = join(dir, "not-coverage.coverage.json");
    await writeFile(notJson, "{ nope");
    await writeFile(notCoverage, JSON.stringify({ version: 1, spec: {} }));
    for (const path of [
      join(dir, "missing.coverage.json"),
      notJson,
      notCoverage,
    ]) {
      await expect(readCoverageDocs([path])).rejects.toMatchObject({
        code: AM3404,
        exitCode: 2,
      });
    }
    await expect(readCoverageDocs([notJson])).rejects.toThrowError(
      /not-json\.coverage\.json/
    );
  });

  it("prints a file it cannot read, and the file system's message, with forward slashes", async () => {
    // A backslash is a file-name character here and a separator on Windows: either way none is printed.
    const coverage = join(dir, "win\\missing.coverage.json");
    await expect(readCoverageDocs([coverage])).rejects.toMatchObject({ code: AM3404 });
    await expect(readCoverageDocs([coverage])).rejects.toThrowError(/^[^\\]*$/);
    const run = join(dir, "win\\missing.ndjson");
    await expect(readMessages(run)).rejects.toThrowError(/^[^\\]*$/);
  });

  it("fails with AM3405 for a document of a version it does not read", async () => {
    const path = join(dir, "v2.coverage.json");
    const doc = JSON.parse(await readFile(fixturePath(COVERAGE), "utf8"));
    await writeFile(path, JSON.stringify({ ...doc, version: 2 }));
    await expect(readCoverageDocs([path])).rejects.toMatchObject({
      code: AM3405,
    });
    await expect(readCoverageDocs([path])).rejects.toThrowError(/version 2/);
  });

  it("masks a secret-shaped value in a document, as it does in a run", async () => {
    const doc = JSON.parse(await readFile(fixturePath(COVERAGE), "utf8"));
    doc.findings[0].steps = [
      "I send Authorization: Bearer abcdefghijklmnop123",
    ];
    const path = join(dir, "secret.coverage.json");
    await writeFile(path, JSON.stringify(doc));
    for (const input of [path, doc]) {
      const [read] = await readCoverageDocs([input]);
      const finding = read?.findings[0];
      expect(JSON.stringify(finding)).toContain(REDACTED);
      expect(JSON.stringify(finding)).not.toContain("abcdefghijklmnop123");
    }
  });
});

describe("buildReport: accent", () => {
  it("puts the accent in the report's config", async () => {
    const out = join(dir, "accent.html");
    await buildReport({
      messages: fixturePath(RUN),
      out,
      accent: "plum",
      config: { title: "Cafe" },
    });
    expect(dataOf(await readFile(out, "utf8")).config).toEqual({
      title: "Cafe",
      accent: "plum",
    });
  });

  it("leaves it out when none is given, so the report is indigo", async () => {
    const out = join(dir, "no-accent.html");
    await buildReport({ messages: fixturePath(RUN), out });
    expect(dataOf(await readFile(out, "utf8")).config).toEqual({});
  });

  it("fails with AM3406, naming the accents, for a name that is not one", async () => {
    expect(() => checkAccent("teal")).toThrowError(ReportError);
    expect(() => checkAccent("teal")).toThrowError(
      /"teal".*indigo, blue, cyan, ink, plum, magenta, orange/
    );
    await expect(
      buildReport({
        messages: fixturePath(RUN),
        out: join(dir, "bad-accent.html"),
        accent: "teal" as never,
      })
    ).rejects.toMatchObject({ code: AM3406 });
    expect(checkAccent("orange")).toBe("orange");
  });
});

// A smoke test of the app itself: the built file runs in a DOM and draws the run.
describe("the report app, built", () => {
  const open = async (
    name: string,
    hash = "",
    envelopes?: readonly Envelope[],
    extra: Partial<BuildReportOptions> = {}
  ): Promise<Document> => {
    const out = join(
      dir,
      `${name}-${Math.random().toString(36).slice(2)}.html`
    );
    await buildReport({
      messages: envelopes ?? fixturePath(`${name}.ndjson`),
      out,
      ...extra,
    });
    // The app is one inline module script in the head, which a browser runs once the page is parsed.
    // the test runs it by hand, as a classic script, in a context whose global is the page's window.
    const built = await readFile(out, "utf8");
    const script =
      /<script type="module" crossorigin>(.*?)<\/script>/s.exec(built)?.[1] ??
      "";
    expect(script).not.toBe("");
    const html = built.replace(
      /<script type="module" crossorigin>.*?<\/script>/s,
      ""
    );
    const { window, document } = parseHTML(html);
    const stubbed = window as unknown as Record<string, unknown>;
    stubbed.location = { hash, href: `file:///report.html${hash}` };
    stubbed.matchMedia = (query: string) => ({
      matches: false,
      media: query,
      addEventListener: noop,
      removeEventListener: noop,
      addListener: noop,
      removeListener: noop,
      onchange: null,
      dispatchEvent: () => false,
    });
    stubbed.ResizeObserver = class {
      observe = noop;
      unobserve = noop;
      disconnect = noop;
    };
    stubbed.requestAnimationFrame = (callback: () => void) =>
      setTimeout(callback, 0);
    stubbed.cancelAnimationFrame = clearTimeout;
    stubbed.localStorage = {
      getItem: () => null,
      setItem: noop,
      removeItem: noop,
    };
    stubbed.setTimeout = setTimeout;
    stubbed.clearTimeout = clearTimeout;
    // A page runs its script with the window as its global object.
    runInNewContext(script, window);
    await new Promise((resolve) => setTimeout(resolve, 150));
    return document;
  };

  it("draws the overview of a run with problems: totals, and what needs attention", async () => {
    const document = await open("all-features");
    const text = document.getElementById("app")?.textContent ?? "";
    expect(text).toContain("6 of 14 scenarios need attention");
    for (const label of [
      "passed",
      "failed",
      "pending",
      "skipped",
      "inconclusive",
      "judge error",
      "budget exceeded",
    ]) {
      expect(text).toContain(label);
    }
    expect(text).toContain("Needs attention");
    expect(text).toContain("AM2506");
    expect(text).toContain("expected the total to be 4.10 but it was 0.00");
  });

  it("says nothing needs attention for a green run, and notes the pending scenario", async () => {
    const document = await open("cafe-run");
    const text = document.getElementById("app")?.textContent ?? "";
    expect(text).toContain("All 47 scenarios that ran passed");
    expect(text).toContain("Nothing needs your attention.");
    expect(text).toContain("1 pending");
    expect(text).not.toContain("Needs attention");
  });

  it("does not call a feature green when it failed before any scenario ran", async () => {
    const document = await open(
      "all-features",
      "#/f/f:features/broken.feature"
    );
    const text = document.getElementById("app")?.textContent ?? "";
    expect(text).toContain("1 of 1 scenarios did not run");
    expect(text).toContain("The feature failed before it ran");
    expect(text).toContain("AM2506");
    expect(text).not.toContain("All 1 scenarios passed");
  });

  it("does not call a feature green when only some of its scenarios ran", async () => {
    const document = await open(
      "all-features",
      "#/f/f:features/partial.feature"
    );
    const text = document.getElementById("app")?.textContent ?? "";
    expect(text).toContain("2 of 3 scenarios did not run");
    expect(text).not.toContain("All 3 scenarios passed");
  });

  it("shows a JSON attachment written as base64 as JSON, not as base64", async () => {
    const asBase64 = fixtureEnvelopes("all-features.ndjson").map((envelope) =>
      envelope.attachment?.fileName === "notes.json"
        ? {
            attachment: {
              ...envelope.attachment,
              contentEncoding: "BASE64",
              body: Buffer.from(envelope.attachment.body, "utf8").toString(
                "base64"
              ),
            },
          }
        : envelope
    ) as Envelope[];
    const key = (
      await buildReport({ messages: asBase64, out: join(dir, "k.html") })
    ).run.scenarios.find(
      (scenario) => scenario.name === "A table of drinks"
    )?.key;
    const document = await open("all-features", `#/s/${key}`, asBase64);
    const details = [...document.querySelectorAll("details.att")];
    const notes = details.find((item) =>
      item.textContent?.includes("notes.json")
    );
    expect(notes).toBeDefined();
    expect(notes?.textContent).toContain("no sugar");
    expect(notes?.textContent).not.toContain(
      Buffer.from('{"note":"no sugar"}').toString("base64")
    );
  });
  describe("the Coverage tab and the accent", () => {
    const withCoverage = (extra: Partial<BuildReportOptions> = {}) => ({
      coverage: [fixturePath(COVERAGE), fixturePath(RICH)],
      ...extra,
    });
    const keyOf = async (name: string): Promise<string | undefined> =>
      (
        await buildReport({
          messages: fixturePath(RUN),
          out: join(dir, "key.html"),
        })
      ).run.scenarios.find((scenario) => scenario.name === name)?.key;
    const tabs = (document: Document): string[] =>
      [...document.querySelectorAll("nav.tabs a")].map(
        (link) => link.textContent ?? ""
      );
    const tick = () => new Promise((resolve) => setTimeout(resolve, 60));

    it("has a Coverage tab only when it was built with coverage", async () => {
      const without = await open("api-coverage-run");
      expect(tabs(without)).toEqual(["Overview", "Features"]);
      const withTab = await open(
        "api-coverage-run",
        "",
        undefined,
        withCoverage()
      );
      expect(tabs(withTab)).toEqual(["Overview", "Features", "Coverage"]);
    });

    it("shows the overview, not an empty tab, for a link to #/coverage in a report without coverage", async () => {
      const document = await open("api-coverage-run", "#/coverage");
      const text = document.getElementById("app")?.textContent ?? "";
      expect(text).toContain("All 7 scenarios passed");
      expect(document.querySelector(".cv")).toBeNull();
    });

    it("draws each document: the measures, the operations with their statuses, the gate and the findings", async () => {
      const document = await open(
        "api-coverage-run",
        "#/coverage",
        undefined,
        withCoverage({ coverage: [fixturePath(COVERAGE)] })
      );
      const text = document.getElementById("app")?.textContent ?? "";
      expect(text).toContain("Cafe orders");
      expect(text).toContain("3 of 4 operations called");
      expect(text).toContain("5 of 7 declared statuses seen");
      expect(text).toContain("The gate failed");
      expect(text).toContain("operations 75% < 90%");
      expect(text).toContain("Seen, but not in the spec");
      expect(text).toContain("matches no operation");
      expect(text).toContain("503");
      const rows = [...document.querySelectorAll("tr.cv-row")];
      expect(
        rows.map((row) => row.querySelector(".cv-opname")?.textContent)
      ).toEqual([
        expect.stringContaining("listOrders"),
        expect.stringContaining("createOrder"),
        expect.stringContaining("getOrder"),
        expect.stringContaining("cancelOrder"),
      ]);
      expect(rows[3]?.textContent).toContain("never called");
      // The statuses of an operation: declared ones, seen or not, and a status it does not declare.
      const chips = [...(rows[1]?.querySelectorAll(".cv-chip") ?? [])].map(
        (chip) => [chip.className.replace("cv-chip ", ""), chip.textContent]
      );
      expect(chips).toEqual([
        ["seen", "201 seen"],
        ["seen", "400 seen"],
        ["und", "503 seen, not declared"],
      ]);
    });

    it("links a finding's scenario to the scenario's page in the run", async () => {
      const key = await keyOf("Review the audit trail");
      expect(key).toBeDefined();
      const document = await open(
        "api-coverage-run",
        "#/coverage",
        undefined,
        withCoverage({ coverage: [fixturePath(COVERAGE)] })
      );
      const link = [...document.querySelectorAll(".fnd a")].find(
        (a) => a.textContent === "Review the audit trail"
      );
      expect(link?.getAttribute("href")).toBe(`#/s/${key}`);
    });

    it("shows a scenario the run does not hold as a name, not a dead link", async () => {
      const doc = JSON.parse(await readFile(fixturePath(COVERAGE), "utf8"));
      doc.findings[0].scenarios = [
        { name: "A scenario of another run", uri: "x.feature" },
      ];
      const document = await open("api-coverage-run", "#/coverage", undefined, {
        coverage: [doc],
      });
      const finding = document.querySelector(".fnd");
      expect(finding?.textContent).toContain("A scenario of another run");
      expect(finding?.querySelector("a")).toBeNull();
    });

    it("opens an operation to its statuses when it is clicked", async () => {
      const document = await open(
        "api-coverage-run",
        "#/coverage",
        undefined,
        withCoverage({ coverage: [fixturePath(COVERAGE)] })
      );
      const button = [
        ...document.querySelectorAll<HTMLButtonElement>(".cv-opbtn"),
      ].find((candidate) => candidate.textContent?.includes("cancelOrder"));
      expect(button?.getAttribute("aria-expanded")).toBe("false");
      button?.click();
      await tick();
      expect(button?.getAttribute("aria-expanded")).toBe("true");
      const detail = document.querySelector(".cv-detail")?.textContent ?? "";
      expect(detail).toContain("0 exchanges in 0 scenarios");
      expect(detail).toContain("204");
      expect(detail).toContain("not seen");
    });

    it("draws an ambiguous match, a skipped spec version and a section for each document", async () => {
      const document = await open(
        "api-coverage-run",
        "#/coverage",
        undefined,
        withCoverage()
      );
      expect(document.querySelectorAll("section.cv-spec")).toHaveLength(2);
      const text = document.getElementById("app")?.textContent ?? "";
      expect(text).toContain("matched by a tie-break");
      expect(text).toContain("1 ambiguous match (ambiguous-match)");
      expect(text).toContain("Not counted");
    });

    it("has no accent picker, and keeps the light and dark toggle and the density toggle", async () => {
      const document = await open("api-coverage-run", "", undefined, {
        accent: "orange",
      });
      expect(document.querySelector(".accent-pick")).toBeNull();
      expect(document.querySelector("select")).toBeNull();
      expect(document.body.textContent).not.toContain("Accent colour");
      const labels = [...document.querySelectorAll("header .ibtn")].map(
        (button) => button.getAttribute("aria-label")
      );
      expect(labels).toEqual([
        "Compact rows",
        expect.stringMatching(/^Switch to (light|dark) theme$/),
      ]);
    });

    it("applies the accent the report was built with, and indigo when there is none", async () => {
      const style = (document: Document): string =>
        [...document.querySelectorAll("style")]
          .map((tag) => tag.textContent ?? "")
          .find((text) => text.startsWith(":root { --accent:")) ?? "";
      expect(
        style(
          await open("api-coverage-run", "", undefined, { accent: "orange" })
        )
      ).toContain("--accent: #e8560b");
      expect(style(await open("api-coverage-run"))).toContain(
        "--accent: #4a5bd4"
      );
    });
  });
});
