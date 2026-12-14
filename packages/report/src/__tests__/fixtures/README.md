# Fixtures

- `cafe-run.ndjson`, `all-features.ndjson`, `cafe-project.json`: runs and project files of the first slice.
- `api-coverage-run.ndjson`: a real run, `autometa run --standalone --format messages:<file>` on
  `examples/cli-tags-dry-run/configs/api-coverage` (seven scenarios against a small cafe service).
- `api-coverage.coverage.json`: the real document `autometa coverage openapi --messages <that run>
  --threshold operations=90 --fail-on undocumented-operation` wrote for it (a failed gate, exit 8).
- `api-coverage-rich.coverage.json`: a document made by the real `computeCoverage` of `@autometa/openapi` for a
  seven-operation cafe spec, over observations written by hand (the scenario names are those of the run above), to
  have the findings the example does not produce: an ambiguous match, a skipped spec version, a status class.
  It is not the output of a run.
- `config-*`: projects for `readReportAccent`.
- `repeated-run.ndjson`, `repeated-flaky-run.ndjson`: real runs of one scenario repeated three times
  (`autometa run --standalone --repeat 3 --format messages:<file>`): in the first the second repetition fails;
  in the second, with `--retries 1`, every repetition fails its first attempt and passes its retry. One
  `testCase` for each repetition, all with the scenario's pickle (D-131).
- `modules-run.ndjson`, `modules-project.json`: the real run of `examples/modules-examples` (`autometa run --standalone
  --format messages -g brew-buddy -g backoffice`, six scenarios, all passed) and its `autometa list --json --groups
  --modules --features`. The features carry `@owner:` tags, which the example's owners panel reads.
- `modules-failing-run.ndjson`: the same run with two feature files edited for the run (an audit-log expectation in
  brew-buddy/menu, and a step text in backoffice/orders/cancellations) so that two scenarios fail. Real output, from
  an edited copy of the example; the edit is not in the example.
- `config-panels`: a project whose config names report panels.
