---
"@autometa/http": patch
---

A failing check, a `capture` attachment and the request and response an `HTTPError` holds now mask credential headers by their name, not only the values the env declares secret. `authorization` and `proxy-authorization` keep their scheme (`Bearer ‹masked›`), `x-api-key` and `api-key` show `‹masked›`, and `cookie` and `set-cookie` keep the cookie names with the values masked. The names are matched whatever their case. A value registered with `registerSecrets` or declared `.secret()` still shows its own name (`Bearer ‹BARISTA_TOKEN›`). A bearer token that a fixture got from a sign-in used to be printed in full.
