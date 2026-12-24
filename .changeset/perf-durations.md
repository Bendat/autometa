---
"@autometa/config": minor
"@autometa/cli": minor
---

Every duration under `perf` is read the same way: a number of milliseconds, one number and unit (`"30s"`, `"1.5h"`), or
hours, minutes and seconds together (`"1m30s"`), which periods alone accepted before. That now holds for `warmUp`, a
model's `duration` and `pacing`, a stage's `duration`, `startAt`, `limits.duration`, `stopOnFail`'s `delay` and `hold`,
time bounds and `--duration`. A value that is not a duration is refused with `AM1007` and one message.
`@autometa/config` exports `parsePerfDuration`, `perfDurationMs` and `notADuration`. A `delay` or `hold` written as a
string now needs its unit.
