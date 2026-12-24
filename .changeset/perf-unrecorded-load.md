---
"@autometa/cli": patch
---

Performance mode: only the smoke pass records what each step asserted. Warm-up and the load leave the assertion
records out, since finding where each assertion was written cost a load about a third of its throughput; an example
iteration shows its steps, hooks, attachments and errors without the list.
