---
"@autometa/http": minor
---

Define the HTTP exchange record that the ledger will write (OpenAPI design 7.1): `HttpExchangeRecord` (version `v: 1`), its JSON Schema `HTTP_EXCHANGE_SCHEMA`, the `HTTP_EXCHANGE_MEDIA_TYPE` (`application/vnd.autometa.http-exchange+json`) and `httpExchangeAttachment(record)`. A record holds the method, the path template when the request had one, the status, the duration, the attempts, the names of the query parameters and headers sent, and the step and scenario it was made in. It never holds a header or body value. Nothing writes the record yet.
