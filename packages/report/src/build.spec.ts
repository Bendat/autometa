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
  jsonForScript,
  readMessages,
  redactEnvelopes,
  renderReport,
} from "./build.js";
import { AM3401, AM3403, ReportError } from "./errors.js";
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

// A smoke test of the app itself: the built file runs in a DOM and draws the run.
describe("the report app, built", () => {
  const open = async (
    name: string,
    hash = "",
    envelopes?: readonly Envelope[]
  ): Promise<Document> => {
    const out = join(dir, `${name}.html`);
    await buildReport({
      messages: envelopes ?? fixturePath(`${name}.ndjson`),
      out,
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
});
