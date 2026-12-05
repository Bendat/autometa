---
"@autometa/http": minor
---

Define the HTTP exchange record that the ledger will write (OpenAPI design 7.1): `HttpExchangeRecord` (`version: 1`, like every Autometa record), its JSON Schema `HTTP_EXCHANGE_SCHEMA`, the `HTTP_EXCHANGE_MEDIA_TYPE` (`application/vnd.autometa.http-exchange+json`) and `httpExchangeAttachment(record)`. A record holds the method, the path template when the request had one, the status, the duration, the attempts, the names of the query parameters and headers sent, and the step it was made in (the attachment itself links to the test step, test case and pickle). It never holds a header or body value. Nothing writes the record yet.
