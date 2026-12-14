import { gunzipSync } from "node:zlib";
import { clearSecrets, redact, registerSecrets } from "@autometa/env";
import { afterEach, describe, expect, it } from "vitest";
import { resolveTemplate, validateTemplatePlaceholders, type TemplateRuntimeContext } from "../templates";

const ctxWith = (overrides: Partial<TemplateRuntimeContext> = {}): TemplateRuntimeContext => ({
  args: {},
  hasTable: false,
  hasDocString: false,
  env: {},
  stepLabel: "I send a message",
  getResponse: () => undefined,
  ...overrides,
});

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

const resolve = (template: unknown, overrides: Partial<TemplateRuntimeContext> = {}) =>
  resolveTemplate(template, ctxWith(overrides));

afterEach(() => {
  clearSecrets();
});

describe("functions in placeholders: parsing and resolving", () => {
  it("encodes a nested call instead of sending it as literal text", () => {
    const change = { before: null, after: { CityNO: 7 } };
    expect(resolve("#(base64(json(change)))", { args: { change } })).toBe(b64(JSON.stringify(change)));
  });

  it("keeps a call inside a longer string and several calls in one string", () => {
    const resolved = resolve("Basic #(base64(env.CREDENTIALS)) and #(urlencode(next))", {
      env: { CREDENTIALS: "cafe:latte" },
      args: { next: "/orders?a=1&b=2" },
    });
    expect(resolved).toBe(`Basic ${b64("cafe:latte")} and ${encodeURIComponent("/orders?a=1&b=2")}`);
  });

  it("reads single-quoted literals, a quote escaped with a backslash, and numbers", () => {
    expect(resolve("#(base64('flat white'))")).toBe(b64("flat white"));
    expect(resolve("#(urlencode('it\\'s a latte'))")).toBe("it's%20a%20latte");
    expect(resolve("#(json(42))")).toBe("42");
    expect(resolve("#(json(-1.5))")).toBe("-1.5");
    expect(resolve("#(base64('has ) and , inside'))")).toBe(b64("has ) and , inside"));
  });

  it("reads a path after a call", () => {
    const pushed = { data: { message: { data: b64(JSON.stringify({ after: { CityNO: 41 }, rows: [{ id: "a" }, { id: "b" }] })) } } };
    expect(resolve("#(parseJson(decodeBase64(pushed.data.message.data)).after.CityNO)", { getResponse: (key) => (key === "pushed" ? ({ response: pushed as never, phrase: "Pushed" }) : undefined) })).toBe(41);
    expect(resolve("#(parseJson('[10,20,30]')[1])")).toBe(20);
    expect(resolve("#(parseJson('{\"rows\":[{\"id\":\"a\"}]}').rows[0].id)")).toBe("a");
  });

  it("a missing path after a call is AM4503", () => {
    expect(() => resolve("#(parseJson('{\"a\":1}').b)")).toThrowError(/AM4503/);
  });

  it("a whole placeholder keeps the function's type; inside a string bytes are an error that says base64", () => {
    expect(resolve("#(parseJson('{\"a\":1}'))")).toEqual({ a: 1 });
    const bytes = resolve("#(gzip('hello'))");
    expect(Buffer.isBuffer(bytes) || bytes instanceof Uint8Array).toBe(true);
    expect(gunzipSync(bytes as Uint8Array).toString("utf8")).toBe("hello");
    expect(() => resolve("zipped: #(gzip('hello'))")).toThrowError(/AM4510.*base64\(/s);
    expect(resolve("#(base64(gzip('hello')))")).toBe(gzipBase64("hello"));
  });

  it("leaves plain placeholders, adjacent placeholders and escapes as they were", () => {
    const args = { a: "first", b: "second" };
    expect(resolve("#(a)#(b)", { args })).toBe("firstsecond");
    expect(resolve("\\#(base64(a))", { args })).toBe("#(base64(a))");
    expect(resolve({ x: "#(a)", y: ["#(b)"] }, { args })).toEqual({ x: "first", y: ["second"] });
  });

  it("applies a call to an argument that is itself a call result inside an object body", () => {
    const body = resolve({ message: { data: "#(base64(json(change)))", messageId: "#(uuid)" } }, { args: { change: { a: 1 } } }) as {
      message: { data: string; messageId: string };
    };
    expect(JSON.parse(Buffer.from(body.message.data, "base64").toString("utf8"))).toEqual({ a: 1 });
    expect(body.message.messageId).toMatch(/^[0-9a-f-]{36}$/i);
  });
});

const gzipBase64 = (text: string) => {
  const sync = (resolve(`#(gzip('${text}'))`) as Uint8Array);
  return Buffer.from(sync).toString("base64");
};

describe("the built-in functions", () => {
  it("json is compact JSON.stringify", () => {
    expect(resolve("#(json(value))", { args: { value: { a: [1, "b"], c: null } } })).toBe('{"a":[1,"b"],"c":null}');
  });

  it("decodeBase64 refuses truncated or misplaced padding instead of dropping bytes", () => {
    expect(resolve("#(decodeBase64('YWJj'))")).toBe("abc");
    expect(resolve("#(decodeBase64('YWI'))")).toBe("ab");
    expect(resolve("#(decodeBase64('YWI='))")).toBe("ab");
    expect(resolve("#(decodeBase64('YQ'))")).toBe("a");
    expect(resolve("#(decodeBase64('YQ=='))")).toBe("a");
    expect(() => resolve("#(decodeBase64('YWJjZ'))")).toThrowError(/AM4510.*not base64/s);
    expect(() => resolve("#(decodeBase64('Y'))")).toThrowError(/AM4510.*not base64/s);
    expect(() => resolve("#(decodeBase64('YQ='))")).toThrowError(/AM4510.*not base64/s);
    expect(() => resolve("#(decodeBase64('Y=Q='))")).toThrowError(/AM4510.*not base64/s);
  });

  it("parseJson's failure never quotes the native parser's view of a secret", () => {
    const secret = "secret-cafe-1234567890-abcdefghijklmnopqrstuvwxyz";
    registerSecrets({ TOKEN: secret });
    let message = "";
    try {
      resolve("#(parseJson(env.TOKEN))", { env: { TOKEN: secret } });
    } catch (error) {
      message = redact(error instanceof Error ? error.message : String(error));
    }
    expect(message).toMatch(/AM4510/);
    expect(message).not.toContain("secret-caf");
    expect(message).toMatch(/position 0/);
  });

  it("parseJson reads JSON text and says what it was given when it is not", () => {
    expect(resolve("#(parseJson(text))", { args: { text: '{"a":[1,2]}' } })).toEqual({ a: [1, 2] });
    expect(() => resolve("#(parseJson(text))", { args: { text: "{not json" } })).toThrowError(/AM4510.*parseJson.*\{not json/s);
  });

  it("base64 encodes text as UTF-8 and refuses an object", () => {
    expect(resolve("#(base64('café ☕'))")).toBe(b64("café ☕"));
    expect(() => resolve("#(base64(value))", { args: { value: { a: 1 } } })).toThrowError(/AM4510.*base64 was given an object; write base64\(json\(/s);
  });

  it("base64url uses the URL-safe alphabet with no padding", () => {
    const text = "subjects?>>>~~~";
    const standard = b64(text);
    expect(standard).toMatch(/[+/=]/);
    const url = resolve("#(base64url(text))", { args: { text } }) as string;
    expect(url).toBe(standard.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
    expect(url).not.toMatch(/[+/=]/);
  });

  it("decodeBase64 reads either alphabet and refuses what is not UTF-8 text", () => {
    const text = "subjects?>>>~~~";
    expect(resolve("#(decodeBase64(encoded))", { args: { encoded: b64(text) } })).toBe(text);
    expect(resolve("#(decodeBase64(encoded))", { args: { encoded: b64(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") } })).toBe(text);
    expect(() => resolve("#(decodeBase64(encoded))", { args: { encoded: Buffer.from([0xff, 0xfe, 0xfd]).toString("base64") } })).toThrowError(/AM4510.*decodeBase64.*3 bytes/s);
    expect(() => resolve("#(decodeBase64('***'))")).toThrowError(/AM4510.*decodeBase64/s);
  });

  it("urlencode is encodeURIComponent", () => {
    expect(resolve("#(urlencode('a b/c?d=é'))")).toBe(encodeURIComponent("a b/c?d=é"));
  });

  it("gzip turns text or bytes into gzipped bytes that compose with base64", () => {
    const encoded = resolve("#(base64(gzip(json(change))))", { args: { change: { a: 1 } } }) as string;
    expect(gunzipSync(Buffer.from(encoded, "base64")).toString("utf8")).toBe('{"a":1}');
    expect(gunzipSync(Buffer.from(resolve("#(gzip(gzip('x')))") as Uint8Array)).length).toBeGreaterThan(0);
  });

  it("a built-in given the wrong number of arguments is AM4510", () => {
    expect(() => resolve("#(base64())")).toThrowError(/AM4510.*base64 takes 1 argument, got 0/s);
    expect(() => resolve("#(base64('a', 'b'))")).toThrowError(/AM4510.*base64 takes 1 argument, got 2/s);
  });
});

describe("custom functions", () => {
  const functions = {
    cents: (amount: unknown) => Math.round(Number(amount) * 100),
    legacyDate: (iso: unknown) => String(iso).slice(0, 10).replaceAll("-", ""),
    boom: () => {
      throw new Error("kaboom");
    },
  };

  it("calls a pack's own function with resolved arguments", () => {
    expect(resolve("#(cents(price))", { functions, args: { price: "4.5" } })).toBe(450);
    expect(resolve("#(legacyDate('2026-12-14T10:00:00Z'))", { functions })).toBe("20261214");
    expect(resolve("#(base64(legacyDate(when)))", { functions, args: { when: "2026-12-14" } })).toBe(b64("20261214"));
  });

  it("wraps a function that throws in AM4510, naming the placeholder and the function", () => {
    expect(() => resolve("#(boom())", { functions })).toThrowError(/AM4510.*"boom".*#\(boom\(\)\).*kaboom/s);
  });
});

describe("a function that is asynchronous", () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };

  it("is AM4510 when it answers with a promise, not a promise written into the request", () => {
    const lookup = async () => ({ id: 7 });
    expect(() => resolve("#(json(lookup()))", { functions: { lookup } })).toThrowError(
      /AM4510.*"lookup".*#\(lookup\(\)\).*synchronous/s
    );
    const thenable = () => ({ then: (done: (value: unknown) => void) => done(1) });
    expect(() => resolve("#(thenable())", { functions: { thenable } })).toThrowError(/AM4510.*synchronous/s);
  });

  it("leaves no unhandled rejection when the promise rejects", async () => {
    process.on("unhandledRejection", onUnhandled);
    try {
      const failing = async () => {
        throw new Error("lookup failed");
      };
      expect(() => resolve("#(failing())", { functions: { failing } })).toThrowError(/AM4510.*synchronous/s);
      await new Promise((done) => setTimeout(done, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});

describe("errors in a placeholder", () => {
  const validate = (template: unknown, functions?: Record<string, never>) =>
    validateTemplatePlaceholders(template, {
      stepLabel: "I send a message",
      argNames: new Set(["change", "drink"]),
      responseKeys: new Set(["order"]),
      ...(functions ? { functions } : {}),
    });

  it("an unknown function is AM4502 with the nearest name, when the template is checked and when it runs", () => {
    expect(() => validate({ data: "#(nope(change))" })).toThrowError(/AM4502.*unknown function "nope"/s);
    expect(() => validate({ data: "#(bas64(change))" })).toThrowError(/AM4502.*unknown function "bas64".*Did you mean "base64"/s);
    expect(() => resolve("#(nope(x))", { args: { x: 1 } })).toThrowError(/AM4502.*unknown function "nope"/s);
    expect(() => resolve("#(urlencod(x))", { args: { x: 1 } })).toThrowError(/AM4502.*Did you mean "urlencode"/s);
  });

  it("checks the arguments of a call, so an unknown name inside one is AM4502", () => {
    expect(() => validate({ data: "#(base64(json(chnge)))" })).toThrowError(/AM4502.*Did you mean "change"/s);
    expect(validate({ data: "#(base64(json(change)))", other: "#(urlencode(order.data.ticket))" }).envKeys).toEqual([]);
  });

  it("collects an env key named inside a call", () => {
    expect(validate({ auth: "Basic #(base64(env.BASIC_CREDENTIALS))" }).envKeys).toEqual(["BASIC_CREDENTIALS"]);
  });

  it("knows the functions a pack declares", () => {
    expect(() => validate({ v: "#(cents(drink))" })).toThrowError(/AM4502.*unknown function "cents"/s);
    expect(validate({ v: "#(cents(drink))" }, { cents: (() => 1) as never }).envKeys).toEqual([]);
  });

  it("a malformed call is AM4502, never literal text", () => {
    for (const bad of ["#(base64(x)", "#(base64(", "#(base64(x,))", "#(base64(,x))", "#(base64(x y))", "#(a.b(x))", "#(base64('open))", "#(base64(x), y)", "#(", "#(json(x)"]) {
      expect(() => resolve(bad, { args: { x: 1 } }), bad).toThrowError(/AM4502/);
      expect(() => validate({ v: bad }), bad).toThrowError(/AM4502/);
    }
  });

  it("an empty placeholder or an empty argument is AM4502", () => {
    expect(() => resolve("#()")).toThrowError(/AM4502/);
    expect(() => resolve("#(base64( ))", {})).toThrowError(/AM4510.*takes 1 argument/s);
  });

  it("names the step and the placeholder in the message", () => {
    expect(() => resolve("x #(nope(1))")).toThrowError(/'I send a message'.*#\(nope\(1\)\)/s);
  });
});

describe("a secret that goes through a function stays masked", () => {
  it("registers the text a function makes from a secret, so the redactor masks it", () => {
    registerSecrets({ CAFE_TOKEN: "secret-cafe-123" });
    const encoded = resolve("#(base64(json(env.CAFE_TOKEN)))", { env: { CAFE_TOKEN: "secret-cafe-123" } }) as string;
    expect(encoded).toBe(b64('"secret-cafe-123"'));
    expect(redact(`header: ${encoded}`)).not.toContain(encoded);
    expect(redact(`header: ${encoded}`)).toContain("‹");
  });

  it("masks the result of a pack's own function from a secret, and each step of a chain", () => {
    registerSecrets({ CAFE_TOKEN: "secret-cafe-123" });
    const reverse = (text: unknown) => [...String(text)].reverse().join("");
    const env = { CAFE_TOKEN: "secret-cafe-123" };
    const reversed = resolve("#(reverse(env.CAFE_TOKEN))", { env, functions: { reverse } }) as string;
    expect(reversed).toBe("321-efac-terces");
    expect(redact(reversed)).not.toBe(reversed);
    const chained = resolve("#(urlencode(reverse(base64(env.CAFE_TOKEN))))", { env, functions: { reverse } }) as string;
    expect(redact(chained)).not.toBe(chained);
  });

  it("masks a secret that went through bytes", () => {
    registerSecrets({ CAFE_TOKEN: "secret-cafe-123" });
    const env = { CAFE_TOKEN: "secret-cafe-123" };
    const encoded = resolve("#(base64(gzip(env.CAFE_TOKEN)))", { env }) as string;
    expect(redact(encoded)).not.toBe(encoded);
  });

  it("masks what a function makes from a numeric or boolean secret", () => {
    registerSecrets({ PIN: "123456" });
    const reverse = (value: unknown) => [...String(value)].reverse().join("");
    const asNumber = (value: unknown) => Number(reverse(value));
    const reversed = resolve("#(reverse(env.PIN))", { env: { PIN: 123456 }, functions: { reverse } }) as string;
    expect(reversed).toBe("654321");
    expect(redact(reversed)).not.toBe(reversed);
    const number = resolve("#(asNumber(env.PIN))", { env: { PIN: 123456 }, functions: { asNumber } });
    expect(number).toBe(654321);
    expect(redact(String(number))).not.toBe("654321");
    const big = resolve("#(reverse(env.PIN))", { env: { PIN: 123456n }, functions: { reverse } }) as string;
    expect(redact(big)).not.toBe(big);
  });

  it("masks what a function makes from an object or array that holds a secret anywhere inside", () => {
    registerSecrets({ CAFE_TOKEN: "secret-cafe-123", PIN: "123456" });
    const env = { BOX: { deep: [{ token: "secret-cafe-123" }], pin: 123456 } };
    const encoded = resolve("#(base64(json(env.BOX)))", { env }) as string;
    expect(redact(encoded)).not.toBe(encoded);
    const pinOnly = resolve("#(base64(json(env.PIN)))", { env: { PIN: [[123456]] } }) as string;
    expect(redact(pinOnly)).not.toBe(pinOnly);
  });

  it("never puts a secret in the mask of what a function made from it", () => {
    const secret = "secret-cafe-123";
    registerSecrets({ TOKEN: secret });
    const reverse = (value: unknown) => [...String(value)].reverse().join("");
    const everyForm = (text: string) => [
      secret,
      reverse(secret),
      Buffer.from(secret).toString("base64"),
      Buffer.from(JSON.stringify(secret)).toString("base64"),
      encodeURIComponent(secret),
    ].every((form) => !text.includes(form));

    const fromPath = resolve("#(base64(json(env.TOKEN)))", { env: { TOKEN: secret } }) as string;
    // The inner json(...) registers the same base64, so its name is the one on the mask: a name, never a value.
    expect(redact(`sent ${fromPath}`)).toMatch(/^sent ‹[a-z0-9]+\(.*env\.TOKEN\)›$/);
    expect(everyForm(redact(`sent ${fromPath}`))).toBe(true);

    const fromLiteral = resolve(`#(reverse('${secret}'))`, { functions: { reverse } }) as string;
    expect(redact(`sent ${fromLiteral}`)).toBe("sent ‹reverse(…)›");
    expect(everyForm(redact(`sent ${fromLiteral}`))).toBe(true);

    const nested = resolve(`#(base64(reverse('${secret}')))`, { functions: { reverse } }) as string;
    // The base64 of the reversed text is a form the inner call registered, so the inner call's name is on the mask.
    expect(redact(nested)).toMatch(/^‹reverse\(…\)›$/);
    expect(everyForm(redact(nested))).toBe(true);

    const afterCall = resolve(`#(parseJson(decodeBase64(base64('{"a":"${secret}"}'))).a)`, {});
    expect(afterCall).toBeDefined();
    expect(everyForm(redact(String(afterCall)))).toBe(true);
  });

  it("masks an object a function made from a secret when it is written into text, however it is written", () => {
    registerSecrets({ TOKEN: "secret-cafe-123" });
    const env = { TOKEN: "secret-cafe-123" };
    const box = (value: unknown) => ({ token: [...String(value)].reverse().join(""), nested: { list: [[...String(value)].reverse().join("")] } });
    const functions = { box };
    const reversed = "321-efac-terces";

    const implicit = resolve("prefix #(box(env.TOKEN))", { env, functions }) as string;
    expect(implicit).toContain(reversed);
    expect(redact(implicit)).not.toContain(reversed);

    const explicit = resolve("prefix #(json(box(env.TOKEN)))", { env, functions }) as string;
    expect(redact(explicit)).not.toContain(reversed);

    // The object itself, as a whole placeholder, is masked where it is later written out.
    const whole = resolve("#(box(env.TOKEN))", { env, functions });
    expect(redact(JSON.stringify(whole))).not.toContain(reversed);

    // An object that holds no secret is written as it is.
    const plain = resolve("prefix #(box('flat white'))", { functions }) as string;
    expect(redact(plain)).toBe(plain);
  });

  it("does not mask what has no secret in it", () => {
    registerSecrets({ CAFE_TOKEN: "secret-cafe-123" });
    const encoded = resolve("#(base64(json(change)))", { args: { change: { drink: "Latte" } } }) as string;
    expect(redact(encoded)).toBe(encoded);
  });
});
