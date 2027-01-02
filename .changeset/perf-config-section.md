---
"@autometa/config": minor
---

Performance mode: an environment can declare a load under `perf`, which `autometa perf` runs. Only an environment
has one: `defineConfig` refuses `perf` in `default`, which every environment would inherit.

- `targets` (required): the origins the load may send to, as `scheme://host[:port]`. A leading `*.` takes in a host
  name's subdomains. A port over 65535, a `*.` on an IP address and a host no URL can hold are refused as config
  errors.
- `model`: a closed model (`vus`, with `duration` or `iterations`, and an optional `pacing`) or an open one (arrivals
  a second in `stages`, with `maxVus`). `groups` runs several models side by side instead, each over the scenarios
  its tag expression selects, with its own `startAt` and `warmUp`. A scenario that no group or two groups select is
  refused (AM3610), and `limits` apply to the peak of the groups together.
- `warmUp`, run unmeasured after the smoke gate and counted toward `limits.duration`; `transport` (`"undici"`, the
  default, or `"fetch"`); `workers`; `assertionRecords` (`"smoke"`, the default, or `"all"`); `grace`; and `limits`,
  the ceilings the command's flags cannot pass. A warm-up longer than `limits.duration` is refused (AM3602).
- `periods`: named windows on the load's clock (`{ from, to, baseline? }`), each with figures of its own. Periods that
  overlap, run backwards, name two baselines or pass the load's planned end are refused (AM3611).
- `thresholds`, on the `run`, `scenarios`, `steps` (by their definition's expression) and `operations`, and per
  period under `thresholds.periods.<name>`. A figure in the wrong unit for its metric is refused. `stopOnFail: true`
  stops a load whose bound keeps failing, with a 30 s `delay` and a 10 s `hold`; `stopOnFail: { delay, hold }` sets
  them.
- Every duration under `perf` is read the same way: milliseconds, one number and unit (`"30s"`, `"1.5h"`), or hours,
  minutes and seconds together (`"1m30s"`). Anything else is refused with AM1007.
- `@autometa/config` exports `parsePerfDuration`, `perfDurationMs` and `notADuration` for durations, and
  `readPerfBound` and `keepsWithin` for bounds.
