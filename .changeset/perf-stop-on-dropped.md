---
"@autometa/cli": patch
---

A run's `dropped` bound with `stopOnFail` now stops a load while it runs: the figures checked each second carry the
arrivals and drops so far, in one process and over workers (protocol 5). Before, drops were known only once a model
ended, so the bound could fail only at the end and the load ran on while it overwhelmed its target.
