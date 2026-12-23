---
"@autometa/http": patch
---

Fix a listener leak: a client with one long-lived signal (a lifetime `signal`, `abortSignal` or a per-call
`signal`, with no timeout) left an `abort` listener on it for every request.

- A transport is now always given a signal of the attempt's own, which follows the client's signals and the
  timeout, with the same reason. A custom transport that compared `options.signal` with your signal by identity
  sees a different object.
- A streamed body is still aborted by those signals while it is read, also when the call has a timeout.
