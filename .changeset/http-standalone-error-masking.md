---
"@autometa/http": patch
---

An `HTTPError` from a client built without `httpClient(...)` no longer carries the raw request and response. Its message, request, response and cause are masked by name as the runner's are: the built-in credential headers and signed-URL parameters, the config's `reporting.mask`, the client's and the request's `mask`, and no `user:pass@` in any URL. The value of a masked query parameter written into `baseUrl`, as in a signed URL, is hidden where a cause repeats it, and so is a masked value of a body given as text, bytes or base64. A cause that repeats a masked value is held as an `Error` with its name, message, stack, system codes and causes, masked; a cause that holds nothing secret is the value that was thrown. Read a raw value from what you sent, or from the response a call returned: the error does not keep it.

With the runner too: userinfo no longer shows in an error or a recorded URL, a cause that repeats a secret is masked, a field a `mask` names is masked in a body that is a class instance, a body that refers to itself no longer keeps a way back to its unmasked original, a declared secret in a `URLSearchParams` or `FormData` body is masked, and a `Blob` or a stream is held as a description (`‹omitted: stream›`), never its content. A streamed response body that a call throws on, or retries past, is cancelled.
