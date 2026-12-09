---
"@autometa/cli": patch
---

`autometa run --standalone` files every scenario under its own feature (and its rule or outline), instead of under the first feature's header, and keeps scenarios that share a name in different features apart. Before, `Apples › count` failing and `Pears › count` passing printed one `✓ Scenario: count` with no error text and exit code 1; now the failure and its error show under `Feature: Apples`. A feature, rule or outline with no name prints as `Feature: (unnamed)`, and two of them stay apart.
