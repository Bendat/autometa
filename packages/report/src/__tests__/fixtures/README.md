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
