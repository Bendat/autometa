---
title: "HTTP step declarations and built-in steps"
sidebar_label: "HTTP steps"
description: "The keys a mapping declaration takes, and the text of every built-in technical and outcome step."
slug: /reference/api/http-steps
---

# HTTP step declarations and built-in steps

The HTTP step packs of `@autometa/autometa` come in two kinds: a pack you declare with `defineHttpSteps`, and the built-in packs `httpSteps` and `httpOutcomeSteps`. This page lists every key a declaration takes and the text of every built-in step. For how to use them, see [Map business phrases to HTTP calls](../../how-to/http-and-apis/mapped-http-steps.md) and [Technical HTTP steps](../../how-to/http-and-apis/technical-http-steps.md).

## Import

```ts
import { defineHttpSteps, httpOutcomeSteps, httpSteps, statusCodeParam } from "@autometa/autometa/http/steps";
```

`defineHttpSteps` builds a mapping pack from a declaration. `httpSteps` is the pack of technical steps, `httpOutcomeSteps` the pack of outcome steps, and `statusCodeParam` a parameter type for a status in your own steps. A pack is attached to a node with `use: [...]`.

## Declarations

A key that a declaration or an options object does not take is refused when the mapping loads, as [`AM4501`](../technical/error-codes.md#am4501). The message names the nearest key it could mean, and the keys the object takes, in the same words wherever the key is written:

```text
AM4501: src/packs/cafe-http-steps.ts:3: 'a barista submits an order for {string}': unknown key "suceeds" in an action. Did you mean "succeeds"? An action takes: args, keyword, request, operation, path, query, headers, withoutHeaders, body, envelope, message, attributes, table, returns, succeeds, fails, mustSucceed and storeAs.
```

A key with no near match is named without a suggestion, and a key that belongs to a different kind of action gets a sentence that says so, as `path` does beside `call`. The lists below are complete.

### The config: `defineHttpSteps(name, config)`

| Key | Takes | Meaning |
| --- | --- | --- |
| `responses` | a record of slot keys to business phrases | Required, at least one. The slots the pack's actions and checks store into ([mapped steps, part 1](../../how-to/http-and-apis/mapped-http-steps.md#1-define-a-mapping-pack-definehttpsteps)) |
| `actions` | a record of phrase to action | The phrases that make requests ([mapped steps, part 1](../../how-to/http-and-apis/mapped-http-steps.md#1-define-a-mapping-pack-definehttpsteps)) |
| `checks` | a record of phrase to check | The phrases that check a stored response ([mapped steps, part 1](../../how-to/http-and-apis/mapped-http-steps.md#1-define-a-mapping-pack-definehttpsteps)) |
| `fields` | a record of human field names to payload paths | Table field names ([mapped steps, part 3](../../how-to/http-and-apis/mapped-http-steps.md#3-data-tables-and-fields)) |
| `schemas` | a record of names to Standard Schema validators | Used by `#schema Name` markers ([mapped steps, part 4](../../how-to/http-and-apis/mapped-http-steps.md#4-fuzzy-markers-is-values)) |
| `spec`, `specs` | one OpenAPI spec, or an array of them | The operations an `operation:` action can name ([mapped steps, part 7](../../how-to/http-and-apis/mapped-http-steps.md#7-multi-service-openapi-routing-and-with-http-)) |
| `clients` | an array of client fixture names | The fixtures the pack may route through when a step names no `http` ([mapped steps, part 7](../../how-to/http-and-apis/mapped-http-steps.md#7-multi-service-openapi-routing-and-with-http-)) |
| `parameterTypes` | an array of `defineParameterType` results | Parameter types the phrases use |
| `functions` | a record of names to functions | Functions a placeholder may call besides the built-ins: `#(cents(price))` ([mapped steps, part 2](../../how-to/http-and-apis/mapped-http-steps.md#functions)) |
| `envelope` | an [envelope](./http-envelopes.md) | What the actions' `message` is wrapped in, and a check's `message` is unwrapped with ([messages in envelopes](../../how-to/http-and-apis/mapped-http-steps.md#messages-in-envelopes)) |

After a suite-tree node, `defineHttpSteps(node, name, config)` takes the same keys, which type the mapping's world from the node, and one more:

| Key | Takes | Meaning |
| --- | --- | --- |
| `http` | a client fixture name, a client, or `(world) => client` | The client every action of the pack sends through ([mapped steps, part 7](../../how-to/http-and-apis/mapped-http-steps.md#a-client-held-by-something-else)). Not with `clients`. Without an anchor it is [`AM4501`](../technical/error-codes.md#am4501) |

### An action

Every action takes `args`, `keyword`, `table`, `succeeds`, `fails`, `mustSucceed` and `storeAs`, and exactly one target (`request`, `operation` or `call`):

| Key | Takes | Target | Meaning |
| --- | --- | --- | --- |
| `request` | `"METHOD /route"` | a request | The request made ([mapped steps, part 1](../../how-to/http-and-apis/mapped-http-steps.md#1-define-a-mapping-pack-definehttpsteps)) |
| `operation` | an OpenAPI `operationId` | a request | The request made, from an attached spec ([mapped steps, part 7](../../how-to/http-and-apis/mapped-http-steps.md#7-multi-service-openapi-routing-and-with-http-)) |
| `path` | a record or a function | a request | Route variables, when `args` does not supply them |
| `message` | a template or a function, as `body` | a request | The payload of a message, sent wrapped in the envelope. An action has a `body` or a `message`, not both, and a `message` needs an envelope on the action or the config ([messages in envelopes](../../how-to/http-and-apis/mapped-http-steps.md#messages-in-envelopes)) |
| `attributes` | a record or a function | a request | The message's attributes, sent as text. Only with `message` |
| `envelope` | an [envelope](./http-envelopes.md) | a request | The envelope this action's `message` is wrapped in, instead of the config's. Only with `message` |
| `query`, `headers`, `withoutHeaders`, `body` | templates or functions | a request | The query, headers, header names left out, and body of the request |
| `returns` | a record of statuses or status classes to schemas | a request | The response schema each status selects |
| `call` | a function that makes the call | a call | The call itself ([mapped steps, part 6](../../how-to/http-and-apis/mapped-http-steps.md#6-code-escapes-and-pack-state-interop)). A `call` makes no request, so the request keys above are refused beside it |
| `args` | an array of names | both | The names of the phrase's parameters, in order. By default they are the `{...}` placeholders of the phrase, in order |
| `keyword` | `"Given"`, `"When"`, or both | both | Which keywords the phrase may follow. Default `"When"` |
| `table` | a table configuration (below) | both | How the step's table is read |
| `succeeds`, `fails` | a status or a list of them | both | The statuses the outcome steps accept ([mapped steps, part 5](../../how-to/http-and-apis/mapped-http-steps.md#5-generic-outcomes-httpoutcomesteps-and-migration-aid)). Defaults: the success statuses of the operation, or `2xx`; and `4xx` |
| `mustSucceed` | `true` or `false` | both | Whether the step fails when the answer is outside `succeeds` ([a request as setup](../../how-to/http-and-apis/mapped-http-steps.md#a-request-as-setup)). Default `true` through `Given`, and an `And` or `But` after one; `false` otherwise |
| `storeAs` | a declared response slot key | both | Where the result is stored, for a check or an outcome step to read. Without it the response is not stored |

### A check

| Key | Takes | Meaning |
| --- | --- | --- |
| `response` | a declared response slot key | Required. The response the check reads |
| `status` | a status, a list, or a range | The status it must have |
| `message` | `true`, or `{ at: "a.path" }` | Reads the response, or the value at a path of its body, as a message of the config's `envelope`: `matches` and `contains` then compare its payload, and `check` gets `ctx.message`. Only with `matches`, `contains` or `check` |
| `matches`, `contains` | a template | The body it must match, or contain |
| `header` | a record of header names to templates | The headers it must have |
| `table` | a table configuration | How the step's table is read |
| `check` | a function | A custom check, which fails the step when it throws |
| `args` | an array of names | The phrase's arguments, as for an action |

A check takes at least one of `status`, `matches`, `contains`, `header` or `check`.

### A table

| Key | Takes | Meaning |
| --- | --- | --- |
| `fills` | a payload path | Where the table's rows are merged into the body |
| `shape` | `"keyValue"` or `"rows"` | How the rows are read. Two columns are `keyValue` by default, and more are `rows` |
| `types` | a record of column names to `"string"`, `"int"`, `"float"`, `"boolean"`, `"json"`, or the name of a `parameterTypes` entry | The type each column is converted to (`AM4505` when a cell does not convert). `"json"` reads a cell as `#null`, `#notpresent`, a JSON value, or else the text, as a `json` column of [a table of your own steps](./data-tables.md#json-cells-absent-null-or-a-value) does |

### `pack.with(...)` on a pack from `defineHttpSteps`

| Key | Takes | Meaning |
| --- | --- | --- |
| `http` | a client fixture name; on an anchored pack also a client, or `(world) => client` | Routes the pack through that client ([mapped steps, part 7](../../how-to/http-and-apis/mapped-http-steps.md#7-multi-service-openapi-routing-and-with-http-)) |
| `space` | `"app"` or `"top"` | Where that client is looked up, when it is not on the node |
| `clients` | an array of client fixture names | The clients the pack may route through, by name |
| `specs` | an array of OpenAPI specs | The specs its `operation:` actions resolve against |
| `name` | a string | The name the pack shows in `autometa steps` and in messages |

The copy needs the client it names. A copy of an anchored pack needs the anchor's world too, so its functions keep their `app` and `env`.

A key the copy does not take is refused where the copy is made, as [`AM4501`](../technical/error-codes.md#am4501). The message names the line that calls `.with(...)`, not the line that defined the pack, so a pack defined in `src/packs/cafe-http-steps.ts` and re-targeted in `src/features/steps/cafe.ts` gives:

```text
AM4501: src/features/steps/cafe.ts:12: cafe.with(...): unknown key "htpp" in the options. Did you mean "http"? The options take: http, space, clients, specs and name.
```

The copy's steps still point at the file that defined the mapping, where `autometa steps` and a failure's location read them.

### `httpSteps.with(...)` (technical steps)

| Key | Takes | Meaning |
| --- | --- | --- |
| `http` | a client fixture name | Routes the steps through that client ([technical steps](../../how-to/http-and-apis/technical-http-steps.md)) |
| `space` | `"app"` or `"top"` | Where that client is looked up |
| `name` | a string | The name the pack shows in messages |
| `payloadDir` | a folder, relative to the project root | Where `Given the request body is the file {string}` looks |
| `schemas` | a record of names to Standard Schema validators | Used by `#schema Name` markers |
| `fields` | a record of human field names to payload paths | Table field names, as in [mapped steps, part 3](../../how-to/http-and-apis/mapped-http-steps.md#3-data-tables-and-fields) |
| `responsePhrase` | a string | The phrase the pack's `"the response"` slot is named by in messages |
| `functions` | a record of names to functions | Functions a placeholder may call besides the built-ins: `#(legacyDate(when))`. A built-in name is [AM4501](../technical/error-codes.md#am4501). See [functions in placeholders](../../how-to/http-and-apis/technical-http-steps.md#functions) |
| `envelope` | an [envelope](./http-envelopes.md) | What "the message" steps wrap a payload in and unwrap a response with. See [messages in envelopes](../../how-to/http-and-apis/technical-http-steps.md#messages-in-envelopes) |

The state that `httpSteps` keeps for its own steps (the pending draft and the saved responses) is not one of these keys, and not part of the state the pack exposes.

## The technical steps

`httpSteps` registers these steps. A `{string}` takes text in double quotes, and `#(...)` placeholders in it are filled in before the step runs. The [technical HTTP steps](../../how-to/http-and-apis/technical-http-steps.md) page shows each one in use.

| Step | Takes | What it does |
| --- | --- | --- |
| `Given the base url is {string}` | a URL | Replaces the client's base URL for the rest of the scenario. |
| `Given the header {string} is {string}` | a name, a value | Adds one header to the next request. |
| `Given the headers are:` | a two-column table | Adds each row as a header to the next request. |
| `Given the query parameter {string} is {string}` | a name, a value | Adds one query parameter to the next request. |
| `Given the query parameters are:` | a two-column table | Adds each row as a query parameter to the next request. |
| `Given the request body is:` | a doc string | Sets the body of the next request. A doc string tagged `json`, `application/json` or `+json`, or untagged and starting with `{` or `[`, is parsed as JSON; any other is sent as text, so an untagged `true` is the text `true`. |
| `Given the request body is the file {string}` | a file path | Reads the body of the next request from a file, relative to `payloadDir` (the project root when it is not set). A `.json` file is parsed and its placeholders filled in; another file is text with its placeholders filled in. |
| `Given the request body is the file {string} with:` | a file path, and a table of paths and values | Reads a `.json` file as the previous step does, then applies the rows in the order written with each path (`source.pos`, `lines[1].sku`; a path the file lacks is made). A value is read as `#null`, `#notpresent`, a whole placeholder, JSON (a number, `true`, `false`, a quoted string, an object, an array), or else text. [AM4505](../technical/error-codes.md#am4505) for a file that is not a JSON object or array, and for a row that is not two cells. |
| `Given the message is:` | a doc string | Sets the payload of the next request's message, read as `the request body is:` reads it. It is wrapped in the pack's `envelope` when the request is sent ([messages in envelopes](../../how-to/http-and-apis/technical-http-steps.md#messages-in-envelopes)). |
| `Given the message is the file {string}` | a file path | Reads the message's payload from a file, as `the request body is the file {string}` does. |
| `Given the message is the file {string} with:` | a file path, and a table of paths and values | Reads a `.json` file as the message's payload and applies the rows to it, as `the request body is the file {string} with:` does. |
| `Given the message attributes are:` | a two-column table | Adds each row as an attribute of the next request's message. A `#notpresent` or `#null` value leaves the attribute out. |
| `When I GET\|POST\|PUT\|PATCH\|DELETE\|QUERY\|HEAD\|OPTIONS {word}` | a route or a full URL | Sends the request with what the earlier steps set, and keeps the response as the current one. There is one step for each verb. |
| `Given GET\|POST\|PUT\|PATCH\|DELETE\|QUERY\|HEAD\|OPTIONS {word} succeeded` | a route or a full URL | Sends the request as the step above does, and fails the step unless the answer is a `2xx` ([a request as setup](../../how-to/http-and-apis/technical-http-steps.md#a-request-as-setup)). There is one step for each verb. |
| `When I save the response as {string}` | a name | Keeps the current response under a name, to read later as `#(name.data.id)`, `#(name.status)` or `#(name.headers.content-type)`. |
| `Then the status is {int}` | a status code | Checks the current response's status code. |
| `Then the status is {string}` | a class, a code or a reason name | Checks the status: a class (`"2xx"`), a code (`"404"`), or a reason name (`"Not Found"`). |
| `Then the response matches:` | a doc string or a two-column table | Checks the whole body, with `#` markers. Against a JSON response, an untagged doc string that is valid JSON (`true`, `null`, `42`, `"text"`, an object, an array) is read as JSON; text that is not is compared as text, and so is a doc string tagged with another media type. Against a text response (a string that was not sent as JSON), an untagged doc string is text unless it opens with `{` or `[`. |
| `Then the response contains:` | a doc string or a two-column table | Checks that the body holds what is given, at any depth, with `#` markers. A doc string is read as it is in `the response matches:`. |
| `Then the response header {string} is {string}` | a name, a value | Checks one response header, by name without regard to case. The value is a literal, `#regex ...`, `#present` or `#notpresent`. |
| `Then the message at {string} matches:` | a path in the response body; a doc string or a table | Unwraps the value at the path with the pack's `envelope`, and checks its whole payload, as `the response matches:` checks a body. |
| `Then the message at {string} contains:` | a path; a doc string or a table | The same, checking that the payload holds what is given. |
| `Then the response message matches:` | a doc string or a table | Unwraps the whole response, headers and body (what a binary CloudEvent needs), and checks the payload. |
| `Then the response message contains:` | a doc string or a table | The same, checking that the payload holds what is given. |
| `Then the message attributes at {string} contain:` | a path, and a two-column table | Checks that the attributes of the message at the path hold each name and value. Names are as written, and values are compared as text, with `#` markers. |

The steps about a message need the pack to have an `envelope`, and fail with [AM4508](../technical/error-codes.md#am4508) without one. A request has a body or a message, never both ([AM4505](../technical/error-codes.md#am4505)).

A body that is not JSON (text, or bytes such as an image) cannot be compared with a payload of keys, so `the response matches:` and `the response contains:` fail with a message that says what the body was (`text (text/html)`, `3 bytes of image/png`) and not with a diff. A text body is compared with the text of a doc string that is not JSON. See [Reading the body: by Content-Type](./http-client.md#reading-the-body-by-content-type).

## The outcome steps

`httpOutcomeSteps` registers these steps. Each names a response by its phrase: the phrase a mapping declares for its response slot, or the `responsePhrase` of a technical pack (`the response` unless it is set). The [mapped steps](../../how-to/http-and-apis/mapped-http-steps.md#5-generic-outcomes-httpoutcomesteps-and-migration-aid) page explains where the line between a success and a failure is.

| Step | Takes | What it checks |
| --- | --- | --- |
| `Then my {string} request succeeded` | a response phrase | The status is one the request declared as success, or `2xx`. |
| `Then my {string} request failed` | a response phrase | The status is one the request declared as failure, or `4xx`. |
| `Then my {string} request succeeded with {string}` | a response phrase, a status name or class | The status is exactly that. A status of 400 or above is refused as [AM4506](../technical/error-codes.md#am4506). |
| `Then my {string} request succeeded with {int}` | a response phrase, a status code | The status is exactly that code. |
| `Then my {string} request failed with {string}` | a response phrase, a status name or class | The status is exactly that. A status below 400 is refused as [AM4506](../technical/error-codes.md#am4506). |
| `Then my {string} request failed with {int}` | a response phrase, a status code | The status is exactly that code. |

## Errors

| Code | When |
| --- | --- |
| [AM4501](../technical/error-codes.md#am4501) | A declaration or an options object has a key it does not take, or a mapping is invalid. A `functions` option holds a built-in name or something that is not a function. |
| [AM4502](../technical/error-codes.md#am4502) | A placeholder names an argument, a response, an env key or a function that does not exist, or cannot be read (a call that is never closed), or a route variable has no value. Also an invalid name for a saved response. |
| [AM4503](../technical/error-codes.md#am4503) | A placeholder reads a field a stored response does not have. |
| [AM4504](../technical/error-codes.md#am4504) | A marker is not valid: a typo, a bad `#regex`, an unknown `#schema`, or a `#?` predicate. |
| [AM4505](../technical/error-codes.md#am4505) | A table, a doc string or a payload file does not read: a bad conversion, a missing file, invalid JSON. |
| [AM4506](../technical/error-codes.md#am4506) | A status is not valid, or the verb of an outcome step disagrees with its status. |
| [AM4507](../technical/error-codes.md#am4507) | An outcome step names a response phrase no node of the chain declares. |
| [AM4508](../technical/error-codes.md#am4508) | A step about a message runs on a pack with no `envelope`. |
| [AM4509](../technical/error-codes.md#am4509) | A response, or a value in it, is not the envelope's shape, or a message cannot be wrapped. |
| [AM4510](../technical/error-codes.md#am4510) | A function in a placeholder threw, was given the wrong number of arguments, or made bytes where text is wanted. |
| [AM2529](../technical/error-codes.md#am2529) | Two response slots on one node chain have the same phrase. |

## Limits

- A mapped phrase makes one request and stores one response. Several requests under one phrase are a `call`.
- The technical steps keep one current response and the responses saved by name. Both belong to the pack: a hand-written step reads the current one with `httpSteps.state.response` and a saved one only through a template.
- A header, a query parameter or a body set by a step is used by the next request only. A base URL stays for the scenario.
- `#?` JavaScript predicates are not markers. Write a matcher with `defineMatcher`.
- Examples read from a file (Karate's dynamic outlines) are not part of the steps. Write the rows in the feature's `Examples:` table.

## See also

- [Technical HTTP steps](../../how-to/http-and-apis/technical-http-steps.md), a full suite and each step in use.
- [Map business phrases to HTTP calls](../../how-to/http-and-apis/mapped-http-steps.md), the mapping packs.
- [Coming from Karate](../../migrating/coming-from-karate.md), the Karate keywords and their Autometa counterparts.
- [The HTTP client](./http-client.md), the client every step runs through.
