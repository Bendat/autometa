import { describe, expect, it } from "vitest";

import { defineEnvelope } from "../envelopes/types";
import { HTTP, type HTTPCreateOptions } from "../http";
import type { HTTPRequest } from "../http-request";
import type { HTTPPlugin } from "../plugins";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

/**
 * A client's credentials belong to its base URL (D-194): a request to another origin (scheme, host or port) is sent
 * without them unless the call says `keepCredentials: true`. Everything else about the client is kept.
 */
const SHOP = "https://shop.example.test";
const STORAGE = "https://storage.example.test";
const TOKEN = "Bearer api-token-7f3a";

interface Sent {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly options: HTTPAdditionalOptions<unknown>;
}

/** Records what would go on the wire: the request's headers with the options' headers over them, as fetch merges them. */
function recorder(replies: number[] = []) {
  const sent: Sent[] = [];
  const transport: HTTPTransport = {
    async send<TRequest, TResponse>(
      request: HTTPRequest<TRequest>,
      options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries({ ...request.headers, ...(options["headers"] as object) })) {
        if (value !== null && value !== undefined) headers[name.toLowerCase()] = String(value);
      }
      sent.push({ url: request.fullUrl, headers, options: { ...options } });
      return {
        status: (replies.shift() ?? 200) as StatusCode,
        statusText: "OK",
        headers: { "content-type": "application/json" },
        data: {} as TResponse,
      };
    },
  };
  return { sent, transport };
}

const only = <T>(list: readonly T[]): T => {
  expect(list).toHaveLength(1);
  return list[0] as T;
};

const CREDENTIALS = {
  Authorization: TOKEN,
  "Proxy-Authorization": "Basic cHJveHk6cGFzcw==",
  Cookie: "session=abc123",
  "X-Api-Key": "key-1",
  "api-key": "key-2",
  "x-session-id": "sess-9",
};
const PLAIN = { "x-tenant": "latte", "user-agent": "cafe-suite" };

const api = (options: HTTPCreateOptions = {}) => {
  const wire = recorder();
  const client = HTTP.create({
    transport: wire.transport,
    baseUrl: `${SHOP}/api`,
    headers: { ...CREDENTIALS, ...PLAIN },
    mask: { headers: ["x-session-id"], query: ["api_token"] },
    ...options,
  });
  return { client, sent: wire.sent };
};

const names = (headers: Record<string, string>): string[] => Object.keys(headers).sort();
const credentialNames = Object.keys(CREDENTIALS).map((name) => name.toLowerCase());

describe("a request to another origin", () => {
  it("sends none of the credential headers, nor a header the client masks, and keeps the rest", async () => {
    const { client, sent } = api();

    const response = await client.with({ baseUrl: STORAGE }).route("cup.jpg").get();

    expect(names(only(sent).headers)).toEqual(["user-agent", "x-tenant"]);
    expect(Object.keys(response.request.headers).sort()).toEqual(["user-agent", "x-tenant"]);
  });

  it("leaves the client it was derived from as it was", async () => {
    const { client, sent } = api();

    await client.with({ baseUrl: STORAGE }).get();
    await client.route("orders").get();

    expect(sent[1]?.url).toBe(`${SHOP}/api/orders`);
    expect(sent[1]?.headers.authorization).toBe(TOKEN);
  });

  it.each([
    ["host", "https://eu.shop.example.test"],
    ["scheme", "http://shop.example.test"],
    ["port", "https://shop.example.test:8443"],
  ])("counts a different %s as another origin", async (_part, baseUrl) => {
    const { client, sent } = api();

    await client.with({ baseUrl }).get();

    expect(only(sent).headers).not.toHaveProperty("authorization");
  });

  it.each([`${SHOP}/other/base`, "https://SHOP.example.test:443/api"])("sends them to the same origin: %s", async (baseUrl) => {
    const { client, sent } = api();

    await client.with({ baseUrl }).get();

    expect(names(only(sent).headers)).toEqual([...credentialNames, ...Object.keys(PLAIN)].sort());
  });

  it.each([" https://storage.example.test", "https:storage.example.test"])("is read from the address as fetch reads it: %j", async (baseUrl) => {
    const { client, sent } = api();

    await client.with({ baseUrl }).get();

    expect(only(sent).headers).not.toHaveProperty("authorization");
  });

  it("is judged the same way when url(...) changes the client it is called on", async () => {
    const { client, sent } = api();

    await client.url(STORAGE).get();

    expect(only(sent).headers).not.toHaveProperty("authorization");
  });

  it("does not get a token a header factory makes", async () => {
    const wire = recorder();
    const client = HTTP.create({ transport: wire.transport, baseUrl: SHOP }).header("authorization", async () => TOKEN);

    await client.with({ baseUrl: STORAGE }).get();
    await client.get();

    expect(wire.sent.map((entry) => entry.headers.authorization)).toEqual([undefined, TOKEN]);
  });

  it("is filtered on every attempt of a retried call", async () => {
    const wire = recorder([503, 200]);
    const client = HTTP.create({ transport: wire.transport, baseUrl: SHOP, headers: { authorization: TOKEN } });

    await client.with({ baseUrl: STORAGE }).throwOnServerError(true).retry({ attempts: 1, delay: 0 }).get();

    expect(wire.sent.map((entry) => entry.headers.authorization)).toEqual([undefined, undefined]);
  });
});

describe("credentials given for the other origin", () => {
  it("are sent when they come with the address, and the inherited ones are not", async () => {
    const { client, sent } = api();

    await client.with({ baseUrl: STORAGE, headers: { authorization: "Bearer storage" } }).get();

    expect(names(only(sent).headers)).toEqual(["authorization", "user-agent", "x-tenant"]);
    expect(only(sent).headers.authorization).toBe("Bearer storage");
  });

  it("are sent when they are set after the address", async () => {
    const { client, sent } = api();

    await client.with({ baseUrl: STORAGE }).header("cookie", "bucket=1").param("access_token", "storage-token").get();

    expect(only(sent).headers.cookie).toBe("bucket=1");
    expect(only(sent).headers).not.toHaveProperty("authorization");
    expect(only(sent).url).toContain("access_token=storage-token");
  });

  it("are sent when they are among one request's own options", async () => {
    const { client, sent } = api();

    await client.with({ baseUrl: STORAGE }).get({ headers: { authorization: "Bearer once" } });

    expect(only(sent).headers.authorization).toBe("Bearer once");
  });

  it("go to the first address a client with no base URL is given, and not to a second one", async () => {
    const wire = recorder();
    const client = HTTP.create({ transport: wire.transport, headers: { authorization: TOKEN } });
    const atShop = client.with({ baseUrl: SHOP });

    await atShop.get();
    await atShop.with({ baseUrl: STORAGE }).get();

    expect(wire.sent.map((entry) => entry.headers.authorization)).toEqual([TOKEN, undefined]);
  });
});

describe("keepCredentials", () => {
  const all = [...credentialNames, ...Object.keys(PLAIN)].sort();

  it.each([
    ["with({ keepCredentials })", (client: HTTP) => client.with({ baseUrl: STORAGE, keepCredentials: true }).get()],
    [".keepCredentials()", (client: HTTP) => client.with({ baseUrl: STORAGE }).keepCredentials().get()],
    ["one request's options", (client: HTTP) => client.with({ baseUrl: STORAGE }).get({ keepCredentials: true })],
  ])("sends them, set with %s", async (_how, call) => {
    const { client, sent } = api();

    await call(client);

    expect(names(only(sent).headers)).toEqual(all);
    expect(only(sent).options).not.toHaveProperty("keepCredentials");
  });

  it("is a setting of the client, inherited by the clients derived from it", async () => {
    const { client, sent } = api({ keepCredentials: true });

    await client.with({ baseUrl: STORAGE }).route("cups").get();

    expect(only(sent).headers.authorization).toBe(TOKEN);
  });

  it.each([
    ["one request's options", (client: HTTP) => client.get({ keepCredentials: false })],
    [".keepCredentials(false)", (client: HTTP) => client.keepCredentials(false).get()],
    ["with({ keepCredentials: false })", (client: HTTP) => client.with({ keepCredentials: false }).get()],
  ])("is turned off again by %s", async (_how, call) => {
    const { client, sent } = api({ keepCredentials: true });

    await call(client.with({ baseUrl: STORAGE }));

    expect(only(sent).headers).not.toHaveProperty("authorization");
  });
});

describe("what a plugin, a hook or the transport options add", () => {
  const auth: HTTPPlugin = {
    name: "auth",
    onRequest({ request }) {
      request.headers["authorization"] = "Bearer from-plugin";
      request.params["access_token"] = "from-plugin";
    },
  };
  const client = (wire: ReturnType<typeof recorder>) =>
    HTTP.create({ transport: wire.transport, baseUrl: SHOP, plugins: [auth] }).onSend("add a cookie", (request) => {
      request.headers["cookie"] = "from-hook=1";
    });

  it("goes to the client's own origin", async () => {
    const wire = recorder();

    await client(wire).get();

    expect(only(wire.sent).headers).toEqual({ authorization: "Bearer from-plugin", cookie: "from-hook=1" });
    expect(only(wire.sent).url).toContain("access_token=from-plugin");
  });

  it("does not go to another origin, though the plugin still runs", async () => {
    const wire = recorder();

    await client(wire).with({ baseUrl: STORAGE }).get();

    expect(only(wire.sent).headers).toEqual({});
    expect(only(wire.sent).url).toBe(`${STORAGE}/`);
  });

  it("does not replace a credential given for the other origin", async () => {
    const wire = recorder();

    await client(wire).with({ baseUrl: STORAGE, headers: { authorization: "Bearer storage" } }).get();

    expect(only(wire.sent).headers).toEqual({ authorization: "Bearer storage" });
  });

  it("is judged by the address a plugin sends the request to", async () => {
    const wire = recorder();
    const reroute: HTTPPlugin = {
      onRequest({ request }) {
        request.baseUrl = STORAGE;
      },
    };

    await HTTP.create({ transport: wire.transport, baseUrl: SHOP, headers: { authorization: TOKEN }, plugins: [reroute] }).get();

    expect(only(wire.sent).headers).not.toHaveProperty("authorization");
  });

  it("drops the credential headers of the client's transport options, and leaves the options as they were", async () => {
    const wire = recorder();
    const shared = HTTP.create({ transport: wire.transport, baseUrl: SHOP }).withOptions({
      headers: { authorization: TOKEN, "x-tenant": "latte" },
    });

    await shared.with({ baseUrl: STORAGE }).get();
    await shared.get();

    expect(wire.sent.map((entry) => entry.headers)).toEqual([{ "x-tenant": "latte" }, { authorization: TOKEN, "x-tenant": "latte" }]);
  });
});

describe("query parameters that carry a credential", () => {
  it("are not taken to another origin when the client inherited them", async () => {
    const { client, sent } = api();
    const withParams = client.params({ access_token: "shop-token", api_token: "shop-key", size: "large" });

    await withParams.with({ baseUrl: STORAGE }).get();
    await withParams.get();

    expect(sent[0]?.url).toBe(`${STORAGE}/?size=large`);
    expect(sent[1]?.url).toBe(`${SHOP}/api?access_token=shop-token&api_token=shop-key&size=large`);
  });

  it("stay when they are part of the other address, such as a signed URL's signature", async () => {
    const { client, sent } = api();
    const signed = `${STORAGE}/cups/latte.jpg?X-Goog-Signature=sig-9f8e&X-Goog-Expires=300`;

    await client.with({ baseUrl: signed }).get();

    expect(only(sent).url).toBe(signed);
  });

});

describe("headers an envelope wrote for the client's own origin", () => {
  // Writes a credential, a header the client masks and, once the message asks for it, a cookie.
  const signed = defineEnvelope<{ session?: string }>({
    name: "signed",
    wrap: (message) => ({
      body: { id: 1 },
      headers: {
        authorization: "Bearer envelope",
        "x-card": "4111",
        ...(message.payload.session !== undefined ? { cookie: message.payload.session } : {}),
      },
    }),
    unwrap: () => ({ payload: {} }),
  });
  const shop = () => {
    const wire = recorder();
    const client = HTTP.create({ transport: wire.transport, baseUrl: SHOP, mask: { headers: ["x-card"] } });
    return { client, sent: wire.sent };
  };
  const written = { authorization: "Bearer envelope", "x-card": "4111" };

  it("stay there when the message is sent to another origin, though it is written again as it is sent", async () => {
    const { client, sent } = shop();
    const message = client.message(signed, { payload: {} });

    await message.with({ baseUrl: STORAGE }).post();
    await message.post();

    expect(sent.map((entry) => entry.headers)).toEqual([{}, written]);
  });

  it("include one the envelope first writes as the message is sent", async () => {
    const { client, sent } = shop();
    const payload: { session?: string } = {};
    const message = client.message(signed, { payload });
    payload.session = "session=1";

    await message.with({ baseUrl: STORAGE }).post();
    await message.post();

    expect(sent.map((entry) => entry.headers)).toEqual([{}, { ...written, cookie: "session=1" }]);
  });

  it("are sent to another origin when the message is written for it", async () => {
    const { client, sent } = shop();

    await client.with({ baseUrl: STORAGE }).message(signed, { payload: { session: "session=2" } }).post();

    expect(only(sent).headers).toEqual({ ...written, cookie: "session=2" });
  });

  it("are sent to another origin when one is set again for it, even to the same value", async () => {
    const { client, sent } = shop();

    await client.message(signed, { payload: {} }).with({ baseUrl: STORAGE }).header("x-card", "4111").post();

    expect(only(sent).headers).toEqual({ "x-card": "4111" });
  });
});

describe("headers of the client's transport options", () => {
  const api = () => {
    const wire = recorder();
    const client = HTTP.create({ transport: wire.transport, baseUrl: SHOP });
    return { client, sent: wire.sent };
  };
  const storageToken = { headers: { authorization: "Bearer storage" } };

  it.each([
    ["withOptions", (client: HTTP) => client.with({ baseUrl: STORAGE }).withOptions(storageToken)],
    ["sharedOptions", (client: HTTP) => client.with({ baseUrl: STORAGE }).sharedOptions(storageToken)],
  ])("belong to the origin in force when %s set them", async (_how, configure) => {
    const { client, sent } = api();
    const storage = configure(client);

    await storage.get();
    await storage.with({ baseUrl: SHOP }).get();
    await storage.with({ baseUrl: "https://elsewhere.example.test" }).get();

    expect(sent.map((entry) => entry.headers.authorization)).toEqual(["Bearer storage", undefined, undefined]);
  });

  it("do not replace the header given with another address once they are withheld there", async () => {
    const { client, sent } = api();

    await client.withOptions(storageToken).with({ baseUrl: STORAGE, headers: { authorization: "Bearer bucket" } }).get();

    expect(only(sent).headers.authorization).toBe("Bearer bucket");
  });

  it("go back to the value given for the origin when a plugin replaces them", async () => {
    const { client, sent } = api();
    const replace: HTTPPlugin = {
      onRequest({ options }) {
        (options["headers"] as Record<string, string>)["authorization"] = "Bearer from-plugin";
      },
    };

    await client.with({ baseUrl: STORAGE }).withOptions(storageToken).plugin(replace).get();

    expect(only(sent).headers.authorization).toBe("Bearer storage");
  });

  it("are not changed for later calls by a plugin that writes to them", async () => {
    const { client, sent } = api();
    let writes = true;
    const once: HTTPPlugin = {
      onRequest({ options }) {
        if (writes) (options["headers"] as Record<string, string>)["cookie"] = "once=1";
        writes = false;
      },
    };
    const configured = client.withOptions({ headers: { "x-tenant": "latte" } }).plugin(once);

    await configured.get();
    await configured.get();

    expect(sent.map((entry) => entry.headers.cookie)).toEqual(["once=1", undefined]);
  });
});

describe("a parameter added to one inherited from another origin", () => {
  it.each([
    ["a list", ["shop-token"], ["bucket-token"], "access_token=bucket-token"],
    ["an object", { shop: "shop-token" }, { bucket: "bucket-token" }, "access_token%5Bbucket%5D=bucket-token"],
  ])("takes only what was added for this origin: %s", async (_kind, inherited, added, query) => {
    const { client, sent } = api();
    const both = client.params({ access_token: inherited }).with({ baseUrl: STORAGE }).params({ access_token: added });

    await both.get();
    await both.with({ baseUrl: `${SHOP}/api` }).get();

    expect(sent[0]?.url).toBe(`${STORAGE}/?${query}`);
    expect(sent[1]?.url).toBe(`${SHOP}/api`);
  });

  it("is added whole when the parameter carries no credential", async () => {
    const { client, sent } = api();

    await client.params({ size: ["small"] }).with({ baseUrl: STORAGE }).params({ size: ["large"] }).get();

    expect(only(sent).url).toBe(`${STORAGE}/?size=small&size=large`);
  });
});

describe("a value a hook or a plugin rewrites in place", () => {
  type Rewrite = (params: Record<string, never>) => void;
  const item = ((params: { access_token: string[] }) => {
    params.access_token[0] = "refreshed";
  }) as unknown as Rewrite;
  const property = ((params: { access_token: { a: string } }) => {
    params.access_token.a = "refreshed";
  }) as unknown as Rewrite;
  const nested = ((params: { access_token: { a: { b: string } } }) => {
    params.access_token.a.b = "refreshed";
  }) as unknown as Rewrite;

  const shapes = [
    ["a list item", ["stale"], item, "access_token=refreshed"],
    ["an object's property", { a: "stale" }, property, "access_token%5Ba%5D=refreshed"],
    ["a nested property", { a: { b: "stale" } }, nested, "access_token%5Ba%5D%5Bb%5D=refreshed"],
  ] as const;

  const byHook = (client: HTTP, rewrite: Rewrite) => client.onSend("refresh", (request) => rewrite(request.params as never));
  const byPlugin = (client: HTTP, rewrite: Rewrite) => client.plugin({ onRequest: ({ request }) => rewrite(request.params as never) });

  describe.each([
    ["an onSend hook", byHook],
    ["a plugin", byPlugin],
  ])("by %s", (_who, add) => {
    it.each(shapes)("is what the client's own origin gets: %s", async (_shape, value, rewrite, query) => {
      const { client, sent } = api();

      await add(client.params({ access_token: value as never }), rewrite).get();

      expect(only(sent).url).toBe(`${SHOP}/api?${query}`);
    });

    it.each(shapes)("is not taken to another origin that inherited the parameter: %s", async (_shape, value, rewrite) => {
      const { client, sent } = api();

      await add(client.params({ access_token: value as never }).with({ baseUrl: STORAGE }), rewrite).get();

      expect(only(sent).url).toBe(`${STORAGE}/`);
    });

    it.each(shapes)("gives way to the value given for another origin: %s", async (_shape, value, rewrite, query) => {
      const { client, sent } = api();

      await add(client.with({ baseUrl: STORAGE }).params({ access_token: value as never }), rewrite).get();

      expect(only(sent).url).toBe(`${STORAGE}/?${query.replace("refreshed", "stale")}`);
    });
  });

  it("is rewritten from the client's value on every call, not from the last one's", async () => {
    const { client, sent } = api();
    const counting = client
      .params({ access_token: { a: { b: "token" } } })
      .onSend("sign", (request) => {
        const token = (request.params as unknown as { access_token: { a: { b: string } } }).access_token.a;
        token.b = `${token.b}!`;
      });

    await counting.get();
    await counting.get();

    expect(sent.map((entry) => entry.url)).toEqual(Array(2).fill(`${SHOP}/api?access_token%5Ba%5D%5Bb%5D=token%21`));
  });

  describe("in the headers of the transport options", () => {
    const refresh: HTTPPlugin = {
      onRequest({ options }) {
        (options["headers"] as { cookie: string[] }).cookie[0] = "session=refreshed";
      },
    };
    const configured = (client: HTTP) => client.withOptions({ headers: { cookie: ["session=stale"] } });

    it("is what the origin they were set for gets, and the client's own value is not changed", async () => {
      const { client, sent } = api();
      const shop = configured(client);

      await shop.plugin(refresh).get();
      await shop.get();

      expect(sent.map((entry) => entry.headers.cookie)).toEqual(["session=refreshed", "session=stale"]);
    });

    it("is not taken to another origin", async () => {
      const { client, sent } = api();

      await configured(client).with({ baseUrl: STORAGE }).plugin(refresh).get();

      expect(only(sent).headers).not.toHaveProperty("cookie");
    });

    it("gives way to the value given for another origin", async () => {
      const { client, sent } = api();

      await configured(client.with({ baseUrl: STORAGE })).plugin(refresh).get();

      expect(only(sent).headers.cookie).toBe("session=stale");
    });
  });
});
