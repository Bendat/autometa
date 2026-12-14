# @autometa/env

Typed environment variables for Autometa: schemas that inherit down the suite tree, layered `.env` files, named
requirements and a redactor for secrets. It has no runtime dependency beyond `@autometa/errors`, and `@autometa/suite-tree`
and `@autometa/autometa` re-export `defineEnv` and `e`, so a project imports them from `@autometa/autometa`.

```ts
import { defineEnv, e } from "@autometa/autometa";

export const cafeEnv = defineEnv({
  CAFE_URL: e.url().default("https://cafe.example"),
  CAFE_SEATS: e.int().default(12),
  CAFE_TOKEN: e.string().secret(),
  CAFE_OWNER: e.string().optional(),
});
```

A group or module refines what it inherits through a `parent` handle:

```ts
export const loyalty = root.group("loyalty", {
  env: (parent) => ({ CAFE_TOKEN: parent.CAFE_TOKEN.required() }),
  requires: ["CAFE_TOKEN"],
});
```

## What is here

| Export | What it is |
| --- | --- |
| `defineEnv(shape)`, `schema.extend(parent => shape)` | a schema; `extend` adds keys and refines inherited ones |
| `e.string()`, `e.url()`, `e.int()`, `e.number()`, `e.port()`, `e.bool()`, `e.enum()`, `e.duration()`, `e.list()`, `e.json()`, `e.from()` | the builders; each is required until `.optional()` or `.default(value)`, and takes `.secret()` and `.narrow(guard)` |
| `EnvOf<typeof schema>`, `InferEnv`, `EnvSchema` | types |
| `loadEnvPool`, `resolveNodeEnv`, `parseDotenv`, `DEFAULT_ENV_FILES` | reading the layers (`.env`, `.env.<profile>`, `.env.local`, `.env.<profile>.local`, the process) and parsing a node's keys |
| `evaluateRequirement`, `describeRequirement` | a requirement is a key, `{ allOf }` or `{ anyOf }` |
| `registerSecrets`, `redact`, `redactError`, `clearSecrets` | the process-wide redactor: a value of six characters or more becomes `‹KEY›` |
| `redactBytes(bytes)` | the same redactor on bytes: a secret in them (as written, URL-encoded, base64) is replaced with the bytes of its mask, whether or not they are valid UTF-8; the same array comes back when none is found. `registerSecrets({ PIN: "hunter2-pin" }); redactBytes(Buffer.from("pin=hunter2-pin"))` holds `pin=‹PIN›` |
| `maskOf(key)` | the mask a key's value is replaced with: `maskOf("PIN")` is `‹PIN›` |

Codes: `AM2521` (an env declaration is not valid) and `AM2524` (a node's env could not be resolved), both in the
[error-codes reference](https://bendat.github.io/autometa/docs/reference/error-codes). The guide is the "Environment" section of
"Write a project as a suite tree".
