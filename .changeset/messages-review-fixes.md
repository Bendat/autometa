---
"@autometa/messages": patch
---

The Messages writer is more faithful to what ran. Only the step that called `Pending(...)` is `PENDING`; the steps after it stay `SKIPPED`, and the reason is read from the execution result and masked by the redactor in the outcome attachment too. A hook that first runs on a later attempt gets a revised `testCase`. A failure outside every step and hook (a world that will not build or dispose) is written on a synthetic `scenario lifecycle` hook step, so the scenario reads as failed. Outline rows that differ only in a data table or doc string are matched to their own Cucumber pickle. Finishing the stream never throws on a write failure (it warns) and always closes the sink. The unreadable-feature warning starts with `AUTOMETA_MESSAGES_FEATURE_UNREADABLE`, exported as `FEATURE_UNREADABLE_WARNING_CODE`.

A retry whose plan did not change reuses the written test case's test step ids. A failure to write the end of the stream or to close the sink warns with `AUTOMETA_MESSAGES_FINISH_FAILED` (exported as `FINISH_FAILED_WARNING_CODE`) and names the file.
