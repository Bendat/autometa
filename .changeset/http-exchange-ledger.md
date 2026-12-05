---
"@autometa/http": minor
---

Add the HTTP exchange ledger: `ledgerPlugin()` records each call of a client as one `application/vnd.autometa.http-exchange+json` attachment on the step or hook that made it (method, template, status, duration, attempts, the names of the query parameters and headers, the step and the scenario; never a header, query or body value), and `scenarioExchanges()` returns the records of the scenario running now. A retried call is one record whose `attempts` counts the tries. Outside an Autometa run the plugin does nothing and the client behaves as before.

Plugin callbacks now receive `exchange` (`{ key, attempt }`): the same `key` for every attempt of one call and a 1-based attempt number. A plugin can also add `onSettled`, called once when the call is over (after the last attempt, with the response when one arrived and the error when the call failed), so it can record a call as a whole: `onResponse` and `onError` also fire for attempts that are retried, and a response can be followed by a retry when a later plugin throws. `HTTPRequest` gains an optional `template` (the path template the request was built from; nothing sets it yet, a plugin can).
