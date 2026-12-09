---
"@autometa/messages": minor
"@autometa/cli": minor
---

The Messages stream now masks with the redactor of `@autometa/env`, so one run has one redactor and one mask. A value declared `.secret()` in any env the run read is masked in `run.ndjson` (as written, URL-encoded, base64 and in a query string) with its key's mask, `‹CAFE_TOKEN›`, as errors, `log` and the HTTP capture already did. Before, the stream knew only environment variables with secret-looking names, and masked them with `***`.

`--format messages` registers those named variables with the env redactor under their own names (`SERVICE_TOKEN` is masked as `‹SERVICE_TOKEN›`), as the fallback D-55 item 5 keeps. A base64 attachment is masked too, searched as bytes with `redactBytes`.

`@autometa/messages` drops `createLiteralRedactor`, `REDACTION_MASK`, the `Redactor` type and the `redact` option of the mapper and the formatter. A tool that writes the stream from code calls `registerSecrets({ NAME: value })` from `@autometa/env`. A value shorter than six characters is no longer masked (the floor was three).

The removals are a public API change, which would be a major bump. The bump is `minor` because `@autometa/messages` is unreleased (0.0.0): nothing published changes.
