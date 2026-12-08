---
"@autometa/http": minor
---

Add the Tier 1 technical HTTP step pack (`httpSteps`) and `.with({ http, space, payloadDir, schemas, fields, responsePhrase, name })` on `@autometa/http/steps`, providing Karate-style request draft steps, file payloads (`Given the request body is the file {string}`), saved response chaining (`#(saved.data.field)`), and fuzzy matcher / status / header assertions with pack-private response slot isolation.
