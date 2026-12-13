import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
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
  checkHistoryOptions,
  jsonForScript,
  parseHistoryLimit,
  readCoverageDocs,
  readHistoryFile,
  readMessages,
  redactEnvelopes,
  renderReport,
} from "./build.js";
import type { BuildReportOptions } from "./build.js";
import { withHistoryLock } from "./lock.js";
import type { ReportData } from "./model/types.js";
import {
  AM3401,
  AM3403,
  AM3404,
  AM3405,
  AM3406,
  AM3407,
  AM3408,
  AM3409,
  ReportError,
} from "./errors.js";
import {
  fixtureEnvelopes,
  fixturePath,
  fixtureRun,
} from "./__tests__/helpers.js";
import { REDACTED } from "./model/redact.js";
import {
  parseHistory,
  serializeHistory,
  toHistoryPoint,
  type HistoryPoint,
} from "./model/history.js";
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
    await expect(readCoverageDocs([coverage])).rejects.toMatchObject({
      code: AM3404,
    });
    await expect(readCoverageDocs([coverage])).rejects.toThrowError(/^[^\\]*$/);
    const run = join(dir, "win\\missing.ndjson");
    await expect(readMessages(run)).rejects.toThrowError(/^[^\\]*$/);
  });

  it("prints the history lock's file-system error with forward slashes", async () => {
    // A file where the history's folder should be: making the folder fails, and Node's message quotes the path.
    // On Windows the backslash is a separator, so "win" is a folder there: make it on every platform.
    const blocker = join(dir, "win\\blocker");
    await mkdir(dirname(blocker), { recursive: true });
    await writeFile(blocker, "");
    const history = join(blocker, "h.jsonl");
    await expect(withHistoryLock(history, async () => undefined, { waitMs: 200 })).rejects.toMatchObject({
      code: AM3407,
    });
    await expect(withHistoryLock(history, async () => undefined, { waitMs: 200 })).rejects.toThrowError(
      /^[^\\]*$/
    );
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

describe("buildReport: history", () => {
  const RUN_FILE = "all-features.ndjson";
  const DAY = 86_400_000;
  /** A run of the fixture, started `days` days before it. */
  const earlier = (days: number, change: (point: HistoryPoint) => void) => {
    const point = toHistoryPoint(fixtureRun(RUN_FILE));
    point.id = `earlier-${days}`;
    point.at -= days * DAY;
    change(point);
    return point;
  };
  const fileOf = async (name: string, points: HistoryPoint[]) => {
    const path = join(dir, name);
    await writeFile(path, serializeHistory(points));
    return path;
  };
  const key = (name: string): string =>
    fixtureRun(RUN_FILE).scenarios.find((s) => s.name === name)?.key ?? "";

  it("has no history, no tab data and no file when none is asked for", async () => {
    const out = join(dir, "no-history.html");
    const result = await buildReport({ messages: fixturePath(RUN_FILE), out });
    expect(dataOf(await readFile(out, "utf8"))).not.toHaveProperty("history");
    expect(result.history).toBeUndefined();
    expect(result.historyWritten).toBeUndefined();
  });

  it("reads the history without writing it when --append is not given, and shows this run last", async () => {
    const path = await fileOf("read-only.jsonl", [
      earlier(2, () => undefined),
      earlier(1, () => undefined),
    ]);
    const before = await readFile(path, "utf8");
    const out = join(dir, "read-only.html");
    const result = await buildReport({
      messages: fixturePath(RUN_FILE),
      out,
      history: path,
    });
    expect(await readFile(path, "utf8")).toBe(before);
    expect(result.historyWritten).toBeUndefined();
    const { history } = dataOf(await readFile(out, "utf8"));
    expect(history?.map((point) => point.id)).toEqual([
      "earlier-2",
      "earlier-1",
      result.run.id,
    ]);
  });

  it("writes this run into the file with --append, once, however often the report is built", async () => {
    const path = join(dir, "append.jsonl");
    for (const again of [1, 2, 3]) {
      const result = await buildReport({
        messages: fixturePath(RUN_FILE),
        out: join(dir, "append.html"),
        history: path,
        append: true,
      });
      expect(result.historyWritten).toBe(resolve(path));
      void again;
    }
    const points = parseHistory(await readFile(path, "utf8"));
    expect(points).toHaveLength(1);
    expect(points[0]?.version).toBe(1);
  });

  it("starts the file when it is not there, with --append or without", async () => {
    const missing = join(dir, "not-yet", "h.jsonl");
    expect(await readHistoryFile(missing)).toEqual([]);
    const result = await buildReport({
      messages: fixturePath(RUN_FILE),
      out: join(dir, "first.html"),
      history: missing,
    });
    expect(result.history).toHaveLength(1);
    const created = await buildReport({
      messages: fixturePath(RUN_FILE),
      out: join(dir, "first.html"),
      history: missing,
      append: true,
    });
    expect(created.history).toHaveLength(1);
    expect(parseHistory(await readFile(missing, "utf8"))).toHaveLength(1);
  });

  it("keeps the newest N runs in the file and in the report", async () => {
    const path = await fileOf(
      "limited.jsonl",
      [5, 4, 3, 2, 1].map((days) => earlier(days, () => undefined))
    );
    const out = join(dir, "limited.html");
    await buildReport({
      messages: fixturePath(RUN_FILE),
      out,
      history: path,
      historyLimit: 3,
      append: true,
    });
    expect(parseHistory(await readFile(path, "utf8")).map((p) => p.id)).toEqual(
      ["earlier-2", "earlier-1", "125"]
    );
    expect(
      dataOf(await readFile(out, "utf8")).history?.map((p) => p.id)
    ).toEqual(["earlier-2", "earlier-1", "125"]);
  });

  it("leaves the file's older runs alone when it only reads, but shows no more than the limit", async () => {
    const path = await fileOf(
      "limited-read.jsonl",
      [3, 2, 1].map((days) => earlier(days, () => undefined))
    );
    const before = await readFile(path, "utf8");
    const result = await buildReport({
      messages: fixturePath(RUN_FILE),
      out: join(dir, "limited-read.html"),
      history: path,
      historyLimit: 2,
    });
    expect(result.history).toHaveLength(2);
    expect(await readFile(path, "utf8")).toBe(before);
  });

  it("carries only the scenarios the run has, and marks the flaky ones", async () => {
    const flat = key("Order a flat white");
    const path = await fileOf("marks.jsonl", [
      earlier(3, (p) => {
        p.scenarios[flat] = ["p", 5];
        p.scenarios.gone = ["f", 5];
      }),
      earlier(2, (p) => {
        p.scenarios[flat] = ["f", 5];
      }),
    ]);
    const out = join(dir, "marks.html");
    await buildReport({ messages: fixturePath(RUN_FILE), out, history: path });
    const data = dataOf(await readFile(out, "utf8"));
    expect(data.history?.some((p) => "gone" in p.scenarios)).toBe(false);
    const scenario = data.run.scenarios.find((s) => s.key === flat);
    expect(scenario?.marks).toEqual([{ kind: "flaky", flips: 2, runs: 3 }]);
  });

  it("writes no trace of a secret in a scenario name, step text or message into the history", async () => {
    const secret = "Bearer abcdefghijklmnop123456";
    const text = JSON.stringify(fixtureEnvelopes(RUN_FILE))
      .replaceAll("Order a flat white", `Order with ${secret}`)
      .replaceAll("Given a basket", `Given I send ${secret}`);
    const messages = JSON.parse(text) as Envelope[];
    const path = join(dir, "secret.jsonl");
    await buildReport({
      messages,
      out: join(dir, "secret.html"),
      history: path,
      append: true,
    });
    const written = await readFile(path, "utf8");
    expect(written).not.toContain("abcdefghijklmnop123456");
    expect(written).not.toContain("Order with");
    expect(written).not.toContain("Given I send");
    expect(written).not.toContain("flat white");
  });

  it("reads a file that holds a secret as redacted, so it cannot be written back", async () => {
    const point = earlier(1, () => undefined);
    point.label = "Bearer abcdefghijklmnop123456";
    const path = await fileOf("secret-in.jsonl", [point]);
    const [read] = await readHistoryFile(path);
    expect(read?.label).toContain(REDACTED);
    expect(JSON.stringify(read)).not.toContain("abcdefghijklmnop123456");
  });

  it("fails with AM3407 for a file that cannot be read, or is not a history", async () => {
    const directory = join(dir, "a-folder.jsonl");
    await mkdir(directory);
    const garbage = join(dir, "garbage.jsonl");
    await writeFile(garbage, "this is not json\n");
    const wrongShape = join(dir, "wrong-shape.jsonl");
    await writeFile(wrongShape, '{"version":1,"id":"x"}\n');
    for (const path of [directory, garbage, wrongShape]) {
      await expect(readHistoryFile(path)).rejects.toMatchObject({
        code: AM3407,
        exitCode: 2,
      });
    }
    await expect(readHistoryFile(garbage)).rejects.toThrowError(
      /garbage\.jsonl.*line 1 is not JSON/
    );
    await expect(
      buildReport({
        messages: fixturePath(RUN_FILE),
        out: join(dir, "bad.html"),
        history: garbage,
        append: true,
      })
    ).rejects.toMatchObject({ code: AM3407 });
    expect(await readFile(garbage, "utf8")).toBe("this is not json\n");
  });

  it("fails with AM3408 for a file of another version, and does not rewrite it", async () => {
    const path = join(dir, "v2.jsonl");
    const line = `${JSON.stringify({
      ...earlier(1, () => undefined),
      version: 2,
    })}\n`;
    await writeFile(path, line);
    await expect(
      buildReport({
        messages: fixturePath(RUN_FILE),
        out: join(dir, "v2.html"),
        history: path,
        append: true,
      })
    ).rejects.toMatchObject({ code: AM3408, exitCode: 2 });
    await expect(readHistoryFile(path)).rejects.toThrowError(/version 2/);
    expect(await readFile(path, "utf8")).toBe(line);
  });

  /** The fixture run as a run of its own: the start moved by `minutes`, and an id. */
  const runAt = (minutes: number, id: string): Envelope[] =>
    fixtureEnvelopes(RUN_FILE).map((envelope) =>
      envelope.testRunStarted
        ? {
            ...envelope,
            testRunStarted: {
              ...envelope.testRunStarted,
              id,
              timestamp: {
                ...envelope.testRunStarted.timestamp,
                seconds:
                  envelope.testRunStarted.timestamp.seconds + minutes * 60,
              },
            },
          }
        : envelope
    );

  it("keeps every run of builds that append to one file at once", async () => {
    const path = join(dir, "concurrent", "history.jsonl"); // the folder is not there yet
    const builds = Array.from({ length: 8 }, (_, n) =>
      buildReport({
        messages: runAt(n + 1, `concurrent-${n}`),
        out: join(dir, `concurrent-${n}.html`),
        history: path,
        append: true,
      })
    );
    await Promise.all(builds);
    const points = await readHistoryFile(path);
    expect(points.map((p) => p.id)).toEqual(
      Array.from({ length: 8 }, (_, n) => `concurrent-${n}`)
    );
    // No lock and no temporary file is left behind.
    expect(await readdir(join(dir, "concurrent"))).toEqual(["history.jsonl"]);
  });

  it("takes over a lock whose process is gone, and one that is too old", async () => {
    const path = join(dir, "stale.jsonl");
    // A pid that cannot belong to a running process.
    await writeFile(`${path}.lock`, JSON.stringify({ pid: 2 ** 22 + 1 }));
    await withHistoryLock(path, async () => undefined, { waitMs: 500 });
    await expect(readdir(dir)).resolves.not.toContain("stale.jsonl.lock");

    await writeFile(`${path}.lock`, JSON.stringify({ pid: process.pid }));
    const old = new Date(Date.now() - 10 * 60_000);
    await utimes(`${path}.lock`, old, old);
    let ran = false;
    await withHistoryLock(
      path,
      async () => {
        ran = true;
      },
      { waitMs: 500, staleMs: 60_000 }
    );
    expect(ran).toBe(true);
    await expect(readdir(dir)).resolves.not.toContain("stale.jsonl.lock");
  });

  it("never removes a lock that another build took over first (a slow taker acts on a stale view)", async () => {
    const path = join(dir, "interleaved.jsonl");
    const lock = `${path}.lock`;
    const deadOwner = JSON.stringify({ pid: 2 ** 22 + 1, token: "dead" });
    await writeFile(lock, deadOwner);
    const log: string[] = [];
    let inside = 0;
    let overlapped = false;
    const enter = (who: string) => {
      inside += 1;
      overlapped ||= inside > 1;
      log.push(`${who}+`);
    };
    const leave = (who: string) => {
      inside -= 1;
      log.push(`${who}-`);
    };
    const gate = () => {
      let open!: () => void;
      const promise = new Promise<void>((done) => (open = done));
      return { promise, open };
    };
    const bJudged = gate();
    const bMayAct = gate();
    const aInside = gate();
    const aMayLeave = gate();

    // B judges the dead owner's lock stale, and is held there.
    const b = withHistoryLock(
      path,
      async () => {
        enter("B");
        leave("B");
      },
      {
        waitMs: 5000,
        afterJudgedStale: async () => {
          bJudged.open();
          await bMayAct.promise;
        },
      }
    );
    await bJudged.promise;
    // A takes the stale lock over, holds the lock, and is inside its work.
    const a = withHistoryLock(
      path,
      async () => {
        enter("A");
        aInside.open();
        await aMayLeave.promise;
        leave("A");
      },
      { waitMs: 5000 }
    );
    await aInside.promise;
    const heldByA = await readFile(lock, "utf8");
    expect(heldByA).not.toBe(deadOwner);

    // B wakes up with its view of the stale lock, and acts on it.
    bMayAct.open();
    await new Promise((done) => setTimeout(done, 200));
    expect(await readFile(lock, "utf8")).toBe(heldByA); // A's lock is still there, untouched
    expect(log).toEqual(["A+"]); // and B is not in

    aMayLeave.open();
    await Promise.all([a, b]);
    expect(log).toEqual(["A+", "A-", "B+", "B-"]);
    expect(overlapped).toBe(false);
    await expect(readdir(dir)).resolves.not.toContain("interleaved.jsonl.lock");
    await expect(readdir(dir)).resolves.not.toContain(
      "interleaved.jsonl.lock.takeover"
    );
  });

  it("keeps a slow owner's lock from going stale by touching it, so a waiter does not overlap", async () => {
    const path = join(dir, "slow.jsonl");
    let inside = 0;
    let overlapped = false;
    const work = (ms: number) => async () => {
      inside += 1;
      overlapped ||= inside > 1;
      await new Promise((done) => setTimeout(done, ms));
      inside -= 1;
    };
    const stale = { staleMs: 150, refreshMs: 30, waitMs: 3000 };
    const first = withHistoryLock(path, work(600), stale);
    await new Promise((done) => setTimeout(done, 20));
    const second = withHistoryLock(path, work(10), stale);
    await Promise.all([first, second]);
    expect(overlapped).toBe(false);
  });

  it("takes over a takeover guard left by a build that died, and waits for a live one", async () => {
    const path = join(dir, "guard.jsonl");
    const guard = `${path}.lock.takeover`;
    // A lock that is stale, and a guard left by a build that is gone.
    await writeFile(`${path}.lock`, JSON.stringify({ pid: 2 ** 22 + 1 }));
    await writeFile(guard, JSON.stringify({ pid: 2 ** 22 + 2 }));
    let ran = false;
    await withHistoryLock(
      path,
      async () => {
        ran = true;
      },
      { waitMs: 2000 }
    );
    expect(ran).toBe(true);
    await expect(readdir(dir)).resolves.not.toContain(
      "guard.jsonl.lock.takeover"
    );

    // A guard held by a live build, just now: a stale lock waits for it, and is not removed.
    await writeFile(`${path}.lock`, JSON.stringify({ pid: 2 ** 22 + 1 }));
    await writeFile(guard, JSON.stringify({ pid: process.pid }));
    const failure = await withHistoryLock(path, async () => undefined, {
      waitMs: 150,
    }).catch((cause: unknown) => cause);
    expect(failure).toMatchObject({ code: AM3407 });
    expect((failure as Error).message).toContain("guard.jsonl.lock");
    expect(await readFile(guard, "utf8")).toContain(String(process.pid));
    await rm(guard);
    await rm(`${path}.lock`);
  });

  it("releases only a lock that still holds its own mark", async () => {
    const path = join(dir, "not-mine.jsonl");
    const lock = `${path}.lock`;
    const other = JSON.stringify({ pid: process.pid, token: "someone-else" });
    await withHistoryLock(path, async () => {
      // Another build has the lock now (this one was wrongly taken to be dead).
      await rm(lock);
      await writeFile(lock, other);
    });
    expect(await readFile(lock, "utf8")).toBe(other);
    await rm(lock);
  });

  it("fails with AM3407, naming the lock, when another build holds it past the wait", async () => {
    const path = join(dir, "held.jsonl");
    const lock = `${path}.lock`;
    await writeFile(lock, JSON.stringify({ pid: process.pid, at: Date.now() }));
    const failure = await withHistoryLock(path, async () => undefined, {
      waitMs: 100,
    }).catch((cause: unknown) => cause);
    expect(failure).toMatchObject({ code: AM3407, exitCode: 2 });
    expect((failure as Error).message).toContain("held.jsonl.lock");
    // The lock that was held is the other build's: it is left alone.
    expect(await readFile(lock, "utf8")).toContain(String(process.pid));
    await rm(lock);
  });

  it("releases the lock when the build fails", async () => {
    const path = join(dir, "failing-lock.jsonl");
    await writeFile(path, "not json\n");
    await expect(
      buildReport({
        messages: fixturePath(RUN_FILE),
        out: join(dir, "failing-lock.html"),
        history: path,
        append: true,
      })
    ).rejects.toMatchObject({ code: AM3407 });
    await expect(readdir(dir)).resolves.not.toContain(
      "failing-lock.jsonl.lock"
    );
  });

  it("compares with the runs before this one, and shows this one last, even against a newer history", async () => {
    const fails = (at: number) =>
      earlier(at, (point) => {
        for (const entry of Object.values(point.scenarios)) entry[0] = "f";
      });
    // Three older runs that failed, and a newer one that passed.
    const path = await fileOf("newer.jsonl", [
      fails(3),
      fails(2),
      fails(1),
      { ...earlier(-1, () => undefined), id: "newer" },
    ]);
    const out = join(dir, "newer.html");
    const result = await buildReport({
      messages: fixturePath(RUN_FILE),
      out,
      history: path,
    });
    expect(result.history?.map((p) => p.id)).toEqual([
      "earlier-3",
      "earlier-2",
      "earlier-1",
      toHistoryPoint(fixtureRun(RUN_FILE)).id,
    ]);
    const data = dataOf(await readFile(out, "utf8"));
    expect(data.history?.at(-1)?.id).toBe(data.run.id);
    expect(data.history).toHaveLength(4);
  });

  it("keeps this run in the history it shows when the limit would have cut it", async () => {
    // Two runs that started after this one, and two before it: the limit of 2 keeps the newest two
    // in the file, which are both newer than this run.
    const path = await fileOf("old-run.jsonl", [
      earlier(-1, () => undefined),
      earlier(-2, () => undefined),
      earlier(3, () => undefined),
      earlier(2, () => undefined),
    ]);
    const result = await buildReport({
      messages: fixturePath(RUN_FILE),
      out: join(dir, "old-run.html"),
      history: path,
      historyLimit: 2,
      append: true,
    });
    const id = toHistoryPoint(fixtureRun(RUN_FILE)).id;
    expect(result.history?.map((p) => p.id)).toEqual(["earlier-2", id]);
    expect((await readHistoryFile(path)).map((p) => p.id)).toEqual([
      "earlier--1",
      "earlier--2",
    ]);
  });

  it("fails with AM3409 for a limit that is not a whole number of runs, and for --append with no file", async () => {
    for (const bad of ["0", "-1", "2.5", "many", ""]) {
      expect(() => parseHistoryLimit(bad)).toThrowError(ReportError);
    }
    expect(() => parseHistoryLimit("many")).toThrowError(/"many"/);
    expect(parseHistoryLimit("12")).toBe(12);
    for (const options of [
      { history: "h.jsonl", historyLimit: 0 },
      { history: "h.jsonl", historyLimit: 1.5 },
      { append: true },
      { historyLimit: 5 },
    ]) {
      expect(() => checkHistoryOptions(options)).toThrowError(
        expect.objectContaining({ code: AM3409, exitCode: 2 })
      );
    }
    expect(checkHistoryOptions({})).toBe(30);
    await expect(
      buildReport({
        messages: fixturePath(RUN_FILE),
        out: join(dir, "nothing.html"),
        append: true,
      })
    ).rejects.toMatchObject({ code: AM3409 });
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
  describe("history", () => {
    const DAY = 86_400_000;
    const RUN_FILE = "all-features.ndjson";
    const named = (name: string): string =>
      fixtureRun(RUN_FILE).scenarios.find((s) => s.name === name)?.key ?? "";
    /** Three earlier runs: one scenario failing for the third run, one that broke only now, one that flips. */
    const earlierRuns = (): HistoryPoint[] =>
      [3, 2, 1].map((days) => {
        const point = toHistoryPoint(fixtureRun(RUN_FILE));
        point.id = `earlier-${days}`;
        point.at -= days * DAY;
        point.scenarios[named("Order a drink that is out of stock")] = [
          "f",
          30,
        ];
        point.scenarios[named("Pay by mastercard")] = ["p", 20];
        // The scenarios that passed on a retry in the fixture ran once in the runs before it.
        for (const entry of Object.entries(point.scenarios)) {
          point.scenarios[entry[0]] = [entry[1][0], entry[1][1]];
        }
        point.scenarios[named("Order a flat white")] =
          days === 2 ? ["f", 20] : ["p", 20];
        point.totals = { passed: 8, failed: 1, pending: 1 };
        return point;
      });
    const withHistory = async (
      hash = "",
      points: HistoryPoint[] = earlierRuns()
    ): Promise<Document> => {
      const path = join(dir, `ui-${Math.random().toString(36).slice(2)}.jsonl`);
      await writeFile(path, serializeHistory(points));
      return open("all-features", hash, undefined, { history: path });
    };
    const tabs = (document: Document): string[] =>
      [...document.querySelectorAll("nav.tabs a")].map(
        (link) => link.textContent ?? ""
      );

    it("has no History tab, no trends and no hero line without a history", async () => {
      const document = await open("all-features");
      expect(tabs(document)).toEqual(["Overview", "Features"]);
      const text = document.getElementById("app")?.textContent ?? "";
      expect(text).not.toContain("Trends");
      expect(document.querySelector(".hero-trend")).toBeNull();
      expect(text).not.toContain("new since last run");
    });

    it("has a History tab, a hero line and a Trends row with a history", async () => {
      const document = await withHistory();
      expect(tabs(document)).toEqual(["Overview", "Features", "History"]);
      const hero = document.querySelector(".hero-trend");
      expect(hero?.textContent).toContain("Pass rate, last 4 runs");
      const trends = document.getElementById("trends-row");
      expect(trends?.textContent).toContain("Trends");
      expect(trends?.textContent).toContain("4 runs");
    });

    it("says what is new since the last run, and what has been failing for a while", async () => {
      const document = await withHistory();
      const list = document.querySelector(".attention")?.textContent ?? "";
      expect(list).toContain("new since last run");
      const links = [...document.querySelectorAll(".attention .sclinks a")];
      const stock = links.find((link) =>
        link.textContent?.startsWith("Order a drink that is out of stock")
      );
      expect(stock?.getAttribute("title")).toContain("failing for 4 runs");
    });

    it("draws the trends charts when the Trends row is opened, with a text alternative", async () => {
      const document = await withHistory();
      const hero = document.querySelector<HTMLButtonElement>(".hero-trend");
      // linkedom has no layout: a real browser scrolls the row into view.
      (
        document.getElementById("trends-row") as unknown as Record<
          string,
          unknown
        >
      ).scrollIntoView = noop;
      hero?.click();
      await new Promise((resolve) => setTimeout(resolve, 80));
      const charts = [...document.querySelectorAll("svg.chart")];
      expect(charts).toHaveLength(2);
      expect(charts[0]?.getAttribute("aria-label")).toMatch(
        /^Pass rate over runs, 4 runs: Pass rate 80%, 80%, 80%, /
      );
      expect(charts[1]?.getAttribute("aria-label")).toContain(
        "Failed scenarios 1, 1, 1, 2"
      );
      expect(charts[1]?.querySelectorAll("path")).toHaveLength(2);
    });

    it("says it is the first run, and draws no chart, for a history of one run", async () => {
      const document = await withHistory("", []);
      expect(tabs(document)).toContain("History");
      const trends = document.getElementById("trends-row");
      expect(trends?.textContent).toContain("appears after the second run");
      expect(document.querySelector(".hero-trend")).toBeNull();
      expect(document.querySelector("svg.chart")).toBeNull();
      const page = await withHistory("#/history", []);
      const text = page.querySelector(".hist")?.textContent ?? "";
      expect(text).toContain("first run in the history");
      expect(page.querySelector(".hrow")).toBeNull();
    });

    it("lists the runs and the controls on the History tab", async () => {
      const document = await withHistory("#/history");
      const hist = document.querySelector(".hist");
      expect(hist?.textContent).toContain("4 runs");
      expect(hist?.querySelectorAll(".runs li")).toHaveLength(4);
      const sorts = [...document.querySelectorAll("#hs option")].map(
        (option) => option.textContent
      );
      expect(sorts).toEqual([
        "Problems first",
        "Most flaky",
        "Failing longest",
        "Slowest on average",
        "Name",
      ]);
      // Order a flat white flips; the two scenarios that passed on a retry in this run count as flaky.
      expect(hist?.textContent).toContain("3 flaky");
      expect(
        document.querySelector('[role="table"]')?.getAttribute("aria-rowcount")
      ).toBe("15");
    });

    it("shows the history of a failing scenario in its callout, and flags a flaky one", async () => {
      const failing = await withHistory(
        `#/s/${named("Order a drink that is out of stock")}`
      );
      const why = failing.querySelector(".why")?.textContent ?? "";
      expect(why).toContain("Failing for 4 runs.");
      expect(why).toContain("It has not passed in the recorded history.");
      expect(failing.querySelector(".why .spark")).not.toBeNull();
      const broke = await withHistory(`#/s/${named("Pay by mastercard")}`);
      const brokeText = broke.querySelector(".why")?.textContent ?? "";
      expect(brokeText).toContain("New since the last run.");
      expect(brokeText).toContain("Last passed in run abc1234 on");
      const flaky = await withHistory(`#/s/${named("Order a flat white")}`);
      expect(flaky.querySelector(".scn")?.textContent).toContain("flaky");
      expect(flaky.querySelector(".scn .why-hist")?.textContent).toContain(
        "Flaky: 2 flips between pass and fail in 4 runs."
      );
    });

    it("lists flaky scenarios that passed under Flaky lately, collapsed", async () => {
      const document = await withHistory();
      const row = document.querySelector(".flaky-group");
      expect(row?.textContent).toContain("Flaky lately");
      expect(row?.textContent).toContain("3 scenarios passed this time");
      expect(row?.querySelector(".disc-body")).toBeNull();
    });

    it("says a green run has flaky scenarios, in one quiet line", async () => {
      const points = earlierRuns().map((point) => ({
        ...point,
        scenarios: Object.fromEntries(
          Object.entries(point.scenarios).map(([key, [, ms]]) => [
            key,
            ["p", ms] as [string, number],
          ])
        ),
      }));
      const green = JSON.stringify(fixtureEnvelopes("cafe-run.ndjson"));
      const run = fixtureRun("cafe-run.ndjson");
      const flipping = run.scenarios[0]?.key ?? "";
      const base = toHistoryPoint(run);
      const history = [3, 2, 1].map((days) => ({
        ...base,
        id: `g${days}`,
        at: base.at - days * DAY,
        scenarios: {
          ...base.scenarios,
          [flipping]: [days === 2 ? "f" : "p", 5] as [string, number],
        },
      }));
      void points;
      void green;
      const path = join(dir, "green.jsonl");
      await writeFile(path, serializeHistory(history));
      const document = await open("cafe-run", "", undefined, { history: path });
      const text = document.getElementById("app")?.textContent ?? "";
      expect(text).toContain("Nothing needs your attention.");
      expect(text).toContain("1 scenario passed but has flipped");
      expect(text).not.toContain("Needs attention");
      expect(document.querySelector(".hero-trend")).toBeNull();
    });

    it("does not call a flaky scenario that was skipped this time passed", async () => {
      const run = fixtureRun("all-features.ndjson");
      const skipped = run.scenarios.find((scenario) => scenario.status === "skipped");
      expect(skipped).toBeDefined();
      const key = skipped?.key ?? "";
      const base = toHistoryPoint(run);
      // The flaky lately count with the skipped scenario stable, then flipping (passed, failed, passed).
      const flakyLately = async (flips: boolean): Promise<string> => {
        const history = [3, 2, 1].map((days) => ({
          ...base,
          id: `s${days}`,
          at: base.at - days * DAY,
          scenarios: {
            ...base.scenarios,
            [key]: [flips && days === 2 ? "f" : "p", 5] as [string, number],
          },
        }));
        const path = join(dir, `skipped-flaky-${flips}.jsonl`);
        await writeFile(path, serializeHistory(history));
        const document = await open("all-features", "", undefined, { history: path });
        return document.querySelector(".flaky-group")?.textContent ?? "";
      };
      const stable = await flakyLately(false);
      expect(await flakyLately(true)).toBe(stable);
    });
  });
});
