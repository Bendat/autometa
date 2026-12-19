import { describe, expect, it } from "vitest";

import { HTTPBuilderError } from "../builder-errors";
import { HTTPRequest } from "../http-request";
import {
  BUILT_IN_QUERY_NAMES,
  MASK,
  clientMaskLayers,
  maskJsonFields,
  maskQueryText,
  maskUrlHeader,
  maskingFor,
  requestMaskLayers,
  revealedBy,
} from "../masking";

const requestWith = (init: {
  client?: Parameters<typeof clientMaskLayers>[0];
  request?: Parameters<typeof requestMaskLayers>[0];
  method?: "GET" | "POST";
  route?: string[];
  template?: string;
  operationId?: string;
}): HTTPRequest<unknown> => {
  const request = new HTTPRequest<unknown>({
    baseUrl: "https://cafe.example.test",
    method: init.method ?? "GET",
    route: init.route ?? ["orders"],
    ...(init.template !== undefined ? { template: init.template } : {}),
  });
  request.masking = [...clientMaskLayers(init.client), ...requestMaskLayers(init.request)];
  if (init.operationId !== undefined) request.operationId = init.operationId;
  return request;
};

describe("masking by name: field paths", () => {
  const body = {
    password: "hunter2-hunter2",
    data: { card: { number: "4242", holder: "Maya" }, items: [{ sku: "flat-white", password: "inner" }] },
    notes: [{ card: { number: "1111" } }],
  };

  it("matches a path exactly, with * for one level and ** for any depth", () => {
    const masking = maskingFor(requestWith({ client: { fields: ["data.card.number", "data.*.sku", "**.password"] } }));
    const masked = maskJsonFields(body, masking) as typeof body;
    expect(masked.data.card.number).toBe(MASK);
    expect(masked.data.card.holder).toBe("Maya");
    expect(masked.password).toBe(MASK);
    // `data.items` is an array: its elements add no segment, so `data.*.sku` is `data`, one level (items), then `sku`.
    expect((masked.data.items[0] as { sku: string; password: string }).sku).toBe(MASK);
    expect((masked.data.items[0] as { sku: string; password: string }).password).toBe(MASK);
    expect(masked.notes[0]?.card.number).toBe("1111");
  });

  it("walks arrays without adding a segment, so a path reaches every element", () => {
    const masking = maskingFor(requestWith({ client: { fields: ["notes.card.number", "data.items.sku"] } }));
    const masked = maskJsonFields(body, masking) as typeof body;
    expect(masked.notes[0]?.card.number).toBe(MASK);
    expect((masked.data.items[0] as { sku: string }).sku).toBe(MASK);
  });

  it("lets ** match no level at all, so **.password finds a password at the root", () => {
    const masking = maskingFor(requestWith({ client: { fields: ["**.password"] } }));
    expect((maskJsonFields({ password: "x-secret-value" }, masking) as { password: string }).password).toBe(MASK);
  });

  it("returns the value itself when nothing matches, and never changes the original", () => {
    const masking = maskingFor(requestWith({ client: { fields: ["**.pin"] } }));
    expect(maskJsonFields(body, masking)).toBe(body);
    const changed = maskingFor(requestWith({ client: { fields: ["password"] } }));
    maskJsonFields(body, changed);
    expect(body.password).toBe("hunter2-hunter2");
  });

  it("masks a whole subtree when the path names an object", () => {
    const masking = maskingFor(requestWith({ client: { fields: ["data.card"] } }));
    expect((maskJsonFields(body, masking) as typeof body).data.card).toBe(MASK);
  });
});

describe("masking by name: query parameters and the built-in signed-URL names", () => {
  it("masks the value of a query parameter in any text with a URL, whatever the case of its name", () => {
    const masking = maskingFor(requestWith({ client: { query: ["api_token"] } }));
    expect(maskQueryText("https://x.test/a?API_TOKEN=abc123&page=2", masking)).toBe(`https://x.test/a?API_TOKEN=${MASK}&page=2`);
    expect(maskQueryText("https://x.test/a?page=2&api_token=abc123#top", masking)).toBe(`https://x.test/a?page=2&api_token=${MASK}#top`);
  });

  it("masks the built-in signed-URL parameters without being asked", () => {
    const masking = maskingFor(requestWith({}));
    for (const name of BUILT_IN_QUERY_NAMES) {
      expect(maskQueryText(`https://storage.example.test/b/f.pdf?${name}=zzz&x=1`, masking)).toBe(
        `https://storage.example.test/b/f.pdf?${name}=${MASK}&x=1`
      );
    }
    expect([...BUILT_IN_QUERY_NAMES].sort()).toEqual(
      [
        "Policy",
        "Signature",
        "X-Amz-Credential",
        "X-Amz-Security-Token",
        "X-Amz-Signature",
        "X-Goog-Credential",
        "X-Goog-Signature",
        "access_token",
        "sig",
        "upload_id",
      ].sort()
    );
  });

  it("masks a built-in name whatever the case of it, as the other names are", () => {
    const masking = maskingFor(requestWith({}));
    for (const name of ["UPLOAD_ID", "Upload_Id", "ACCESS_TOKEN", "signature", "POLICY", "policy", "x-goog-signature"]) {
      expect(maskQueryText(`https://storage.example.test/b/f.pdf?${name}=zzz&x=1`, masking)).toBe(
        `https://storage.example.test/b/f.pdf?${name}=${MASK}&x=1`
      );
    }
  });

  it("does not mask a bare key by default: a name that generic is for the config's mask", () => {
    expect(maskQueryText("https://x.test/a?key=abc&page=1", maskingFor(requestWith({})))).toBe("https://x.test/a?key=abc&page=1");
  });

  it("masks the upload session id in a URL a response header carries, and leaves the other parameters", () => {
    const masking = maskingFor(requestWith({}));
    expect(maskUrlHeader("Location", "https://storage.example.test/upload?upload_id=abc&name=x", masking)).toBe(
      `https://storage.example.test/upload?upload_id=${MASK}&name=x`
    );
    expect(maskUrlHeader("content-location", "/upload/session?access_token=abc", masking)).toBe(`/upload/session?access_token=${MASK}`);
  });

  it("leaves other parameters, and text with no query, as they are", () => {
    const masking = maskingFor(requestWith({}));
    const text = "GET https://x.test/orders?status=open failed";
    expect(maskQueryText(text, masking)).toBe(text);
  });
});

describe("scopes: the most specific one wins", () => {
  it("lets a client reveal what the config masks, and a request mask again what the client revealed", () => {
    const wide = requestWith({ client: { fields: ["**.password"] } });
    expect(maskingFor(wide).field(["user", "password"])).toBe("masked");

    const revealing = requestWith({ client: [{ fields: ["**.password"] }, { reveal: { fields: ["user.password"] } }] });
    expect(maskingFor(revealing).field(["user", "password"])).toBe("revealed");
    expect(maskingFor(revealing).field(["other", "password"])).toBe("masked");

    const again = requestWith({ client: [{ fields: ["**.password"] }, { reveal: { fields: ["user.password"] } }], request: { fields: ["user.password"] } });
    expect(maskingFor(again).field(["user", "password"])).toBe("masked");
  });

  it("applies a rule with where only to the operation it names", () => {
    const rules = [{ fields: ["**.password"] }, { where: ["POST /v1/sessions"], reveal: { fields: ["**.password"] } }];
    const other = requestWith({ client: rules, method: "POST", route: ["v1", "orders"] });
    expect(maskingFor(other).field(["password"])).toBe("masked");
    const sessions = requestWith({ client: rules, method: "POST", route: ["v1", "sessions"] });
    expect(maskingFor(sessions).field(["password"])).toBe("revealed");
    const sessionsGet = requestWith({ client: rules, method: "GET", route: ["v1", "sessions"] });
    expect(maskingFor(sessionsGet).field(["password"])).toBe("masked");
  });

  it("matches a where of METHOD /path/{param} against the template and against the concrete path", () => {
    const rules = [{ where: "GET /v1/orders/{id}", fields: ["secretNote"] }];
    const concrete = requestWith({ client: rules, route: ["v1", "orders", "o_1"] });
    expect(maskingFor(concrete).field(["secretNote"])).toBe("masked");
    const templated = requestWith({ client: rules, route: ["v1", "orders", "o_1"], template: "/v1/orders/{id}" });
    expect(maskingFor(templated).field(["secretNote"])).toBe("masked");
    const nested = requestWith({ client: rules, route: ["v1", "orders", "o_1", "lines"] });
    expect(maskingFor(nested).field(["secretNote"])).toBe("plain");
  });

  it("matches a where that is an operationId against the operation the client found", () => {
    const rules = [{ where: "createSession", fields: ["password"] }];
    expect(maskingFor(requestWith({ client: rules, operationId: "createSession" })).field(["password"])).toBe("masked");
    expect(maskingFor(requestWith({ client: rules, operationId: "listOrders" })).field(["password"])).toBe("plain");
    expect(maskingFor(requestWith({ client: rules })).field(["password"])).toBe("plain");
  });

  it("puts a where rule above the client's plain rules whatever the order they were written in", () => {
    const rules = [{ where: ["POST /v1/sessions"], reveal: { fields: ["password"] } }, { fields: ["password"] }];
    const sessions = requestWith({ client: rules, method: "POST", route: ["v1", "sessions"] });
    expect(maskingFor(sessions).field(["password"])).toBe("revealed");
  });

  it("masks by name for headers case-insensitively and reveals them the same way", () => {
    const masking = maskingFor(requestWith({ client: [{ headers: ["X-Session-Id"] }] }));
    expect(masking.header("x-session-id")).toBe("masked");
    const revealed = maskingFor(requestWith({ client: [{ headers: ["X-Session-Id"] }, { reveal: { headers: ["x-session-id"] } }] }));
    expect(revealed.header("X-SESSION-ID")).toBe("revealed");
  });
});

describe("reveal", () => {
  it("is refused for a built-in name above the request scope, with a code", () => {
    const refuse = () => clientMaskLayers({ reveal: { query: ["X-Goog-Signature"] } });
    expect(refuse).toThrow(HTTPBuilderError);
    expect(refuse).toThrow(/^AM4114: /);
    for (const name of ["upload_id", "Access_Token", "Policy", "Signature"]) {
      expect(() => clientMaskLayers({ reveal: { query: [name] } })).toThrow(/^AM4114: /);
    }
    expect(() => clientMaskLayers({ reveal: { headers: ["Authorization"] } })).toThrow(/^AM4114: /);
    expect(() => clientMaskLayers([{ where: "POST /v1/files", reveal: { query: ["sig"] } }])).toThrow(/^AM4114: /);
  });

  it("is allowed for a built-in name at the request scope, and then shown", () => {
    const request = requestWith({ request: { reveal: { query: ["X-Goog-Signature"] } } });
    expect(maskingFor(request).query("X-Goog-Signature")).toBe("revealed");
    expect(maskQueryText("https://s.example.test/f?X-Goog-Signature=abc", maskingFor(request))).toBe("https://s.example.test/f?X-Goog-Signature=abc");
  });

  it("is not a thing a where in a per-request mask can say", () => {
    expect(() => requestMaskLayers({ where: "GET /x", fields: ["a"] } as never)).toThrow(/^AM4114: /);
  });

  it("reports what a rule showed, by name, and nothing else", () => {
    const request = requestWith({ client: [{ fields: ["**.password"], headers: ["x-session-id"] }, { reveal: { fields: ["password"], headers: ["x-session-id"] } }] });
    request.headers = { "x-session-id": "s_1", accept: "application/json" };
    const found = revealedBy(request, { headers: {}, data: { password: "p", other: { password: "q" } } });
    expect(found).toEqual({ headers: ["x-session-id"], fields: ["password"] });
  });

  it("reports nothing when nothing was revealed", () => {
    expect(revealedBy(requestWith({ client: { fields: ["password"] } }), { headers: {}, data: { password: "p" } })).toBeUndefined();
  });
});

describe("a mask option that is not valid is AM4114", () => {
  it.each([
    ["an unknown key", { feilds: ["a"] }],
    ["a field that is not a string", { fields: [3] }],
    ["an empty field path", { fields: [""] }],
    ["an empty segment in a path", { fields: ["a..b"] }],
    ["a header that is not a string", { headers: [null] }],
    ["a where that is not a string", { where: [7], fields: ["a"] }],
    ["a reveal that is not an object", { reveal: ["a"] }],
  ])("%s", (_name, option) => {
    const refuse = () => clientMaskLayers(option as never);
    expect(refuse).toThrow(HTTPBuilderError);
    expect(refuse).toThrow(/^AM4114: /);
  });
});

describe("matching names and paths takes linear time on hostile input", () => {
  const within = (run: () => void, ms = 5_000) => {
    const started = performance.now();
    run();
    expect(performance.now() - started).toBeLessThan(ms);
  };

  it("matches a request path of 50 000 slashes against a where rule", () => {
    const request = requestWith({
      client: [{ where: "GET /orders/{id}", fields: ["password"] }],
      template: `/orders/${"/".repeat(50_000)}x`,
    });
    within(() => {
      expect(maskingFor(request).field(["password"])).toBe("plain");
    });
  });

  it("reads a where rule of 25 000 opening braces", () => {
    const request = requestWith({ client: [{ where: `GET /${"{{".repeat(25_000)}`, fields: ["password"] }], template: "/orders/{id}" });
    within(() => {
      expect(maskingFor(request).field(["password"])).toBe("plain");
    });
  });

  it("reads a where rule with 50 000 spaces after the method", () => {
    const request = requestWith({ client: [{ where: `GET${" ".repeat(50_000)}`, fields: ["password"] }] });
    within(() => {
      expect(maskingFor(request).field(["password"])).toBe("plain");
    });
  });

  const nested = (levels: number): unknown => {
    let body: unknown = { zzy: 1 };
    for (let level = 0; level < levels; level += 1) body = { level, inner: body };
    return body;
  };

  it("matches many ** against a deep body with work that grows with the body, not with its square", () => {
    const segments = 41;
    const walk = (levels: number): number => {
      const masking = maskingFor(requestWith({ client: { fields: [`${"**.".repeat(40)}zzz`] } }));
      const body = nested(levels);
      expect(maskJsonFields(body, masking)).toBe(body);
      return masking.fieldWork;
    };
    const small = walk(200);
    const large = walk(400);
    // Each node costs at most the places of the glob, so the work is bounded by the size of the input.
    expect(small).toBeLessThanOrEqual(2 * 200 * (segments + 1));
    expect(large).toBeLessThanOrEqual(2 * 400 * (segments + 1));
    // Twice the depth is about twice the work (a walk that re-matched each prefix would be four times).
    expect(large / small).toBeLessThan(2.5);
  });

  it("counts the work of a wide body by its nodes", () => {
    const masking = maskingFor(requestWith({ client: { fields: ["**.password", "data.*.card.number"] } }));
    const body = { rows: Array.from({ length: 2_000 }, (_, at) => ({ at, user: { name: "maya", password: "p" } })) };
    const out = maskJsonFields(body, masking) as typeof body;
    expect(out.rows[1_999]?.user.password).toBe(MASK);
    // Four nodes of a row, two globs of three and five places each, and the closure of a `**`: a small constant per node.
    expect(masking.fieldWork).toBeLessThan(2_000 * 4 * 12);
  });

  it("still finishes a deep body quickly, as a backstop for the counts above", () => {
    const masking = maskingFor(requestWith({ client: { fields: [`${"**.".repeat(40)}zzz`] } }));
    within(() => {
      maskJsonFields(nested(400), masking);
    }, 5_000);
  });

  it("still matches a templated path with a parameter, and a trailing slash", () => {
    const masking = maskingFor(requestWith({ client: [{ where: "GET /orders/{id}/", fields: ["password"] }], template: "/orders/{id}" }));
    expect(masking.field(["password"])).toBe("masked");
    const other = maskingFor(requestWith({ client: [{ where: "GET /orders/{id}", fields: ["password"] }], template: "/menu/{id}" }));
    expect(other.field(["password"])).toBe("plain");
  });
});

describe("a query value runs to the end of the parameter", () => {
  const masking = () => maskingFor(requestWith({ client: { query: ["api_token"] } }));

  it("includes an apostrophe and a quote in the value", () => {
    expect(maskQueryText("https://x.test/a?api_token=prefix'supersecret&ok=1", masking())).toBe(`https://x.test/a?api_token=${MASK}&ok=1`);
    expect(maskQueryText('https://x.test/a?api_token=prefix"supersecret&ok=1', masking())).toBe(`https://x.test/a?api_token=${MASK}&ok=1`);
    expect(maskQueryText("https://x.test/a?ok=1&api_token=a'b\"c<d>e#top", masking())).toBe(`https://x.test/a?ok=1&api_token=${MASK}#top`);
  });

  it("ends at whitespace when the URL sits in a sentence", () => {
    expect(maskQueryText("GET https://x.test/a?api_token=ab'cd failed: refused", masking())).toBe(
      `GET https://x.test/a?api_token=${MASK} failed: refused`
    );
  });

  it("masks the URLs of a Link header between < and >, and leaves its parameters", () => {
    const value = `<https://x.test/a?api_token=pre'fix&page=2>; rel="next", <https://x.test/b?api_token=zz"z>; rel="prev"`;
    expect(maskUrlHeader("Link", value, masking())).toBe(
      `<https://x.test/a?api_token=${MASK}&page=2>; rel="next", <https://x.test/b?api_token=${MASK}>; rel="prev"`
    );
  });

  it("reads a Link header with no closing > in linear time", () => {
    const started = performance.now();
    expect(maskUrlHeader("link", `${"<".repeat(50_000)}`, masking())).toBe("<".repeat(50_000));
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("marks a revealed name found in a URL header", () => {
    const revealing = maskingFor(requestWith({ client: { query: ["api_token"] }, request: { reveal: { query: ["api_token"] } } }));
    const hits = new Set<string>();
    expect(maskUrlHeader("location", "https://x.test/a?api_token=abc", revealing, hits)).toBe("https://x.test/a?api_token=abc");
    expect([...hits]).toEqual(["api_token"]);
  });
});

describe("a query name is matched by its base", () => {
  const masking = maskingFor(requestWith({ client: { query: ["api_token"] } }));

  it.each(["api_token[]", "api_token[0]", "api_token[k]", "api_token[k][j]", "api_token.k", "API_TOKEN[0]", "api_token%5B0%5D"])(
    "masks %s",
    (name) => {
      expect(maskQueryText(`https://x.test/a?${name}=abc&page=1`, masking)).toBe(`https://x.test/a?${name}=${MASK}&page=1`);
    }
  );

  it("does not mask a name that only starts the same, or a different base", () => {
    for (const name of ["api_tokens", "api_token_2", "x.api_token", "x[api_token]", "my_api_token"]) {
      expect(maskQueryText(`https://x.test/a?${name}=abc`, masking)).toBe(`https://x.test/a?${name}=abc`);
    }
  });

  it("reveals by the same rule", () => {
    const revealing = maskingFor(requestWith({ client: { query: ["api_token"] }, request: { reveal: { query: ["api_token"] } } }));
    expect(maskQueryText("https://x.test/a?api_token[0]=abc", revealing)).toBe("https://x.test/a?api_token[0]=abc");
  });
});

describe("a body nested past the depth limit", () => {
  it("is never returned unmasked: the part beyond 500 levels is omitted from the recorded copy", () => {
    let body: Record<string, unknown> = { password: "hunter2-deep-secret", visible: "kept" };
    for (let level = 0; level < 502; level += 1) body = { inner: body, level };
    const masking = maskingFor(requestWith({ client: { fields: ["**.password"] } }));
    const masked = maskJsonFields(body, masking);
    const shown = JSON.stringify(masked);
    expect(shown).not.toContain("hunter2-deep-secret");
    expect(shown).toContain("‹omitted: nested beyond 500 levels›");
    // The original, which the test holds, is untouched.
    expect(JSON.stringify(body)).toContain("hunter2-deep-secret");
  });

  it("still masks a password at depth 499 and leaves a shallow body alone", () => {
    let body: Record<string, unknown> = { password: "p-499" };
    for (let level = 0; level < 498; level += 1) body = { inner: body };
    const masking = maskingFor(requestWith({ client: { fields: ["**.password"] } }));
    expect(JSON.stringify(maskJsonFields(body, masking))).not.toContain("p-499");
    expect(JSON.stringify(maskJsonFields(body, masking))).not.toContain("omitted");
  });
});
