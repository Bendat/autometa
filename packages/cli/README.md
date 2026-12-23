# @autometa/cli

The `autometa` command-line runner for Autometa feature files. It runs your features, lists the groups and modules of a project, reports steps that are undefined or ambiguous, and checks the environment a run needs, all without a runner of its own.

You do not install this package directly. It comes with `@autometa/autometa`, whose `autometa` bin runs the same program, so a project that lists `@autometa/autometa` runs the command with `pnpm exec autometa`.

```bash
pnpm exec autometa run --standalone
```

## Commands

| Command | What it does |
| --- | --- |
| `autometa run` | Executes your feature files, on the standalone runtime or on the runner your config names. |
| `autometa list` | Lists the groups and modules of the project, as text or JSON for CI job matrices. |
| `autometa steps` | Reports undefined, ambiguous, out-of-scope and unused steps, without running anything. |
| `autometa verify` | Checks the project in stages (parse, resolve, bind), without running anything. |
| `autometa env check` | Checks that this machine, in the selected profile, has the environment the scenarios need. |
| `autometa generate openapi` | Generates typed code from the OpenAPI specs in the config. |
| `autometa coverage openapi` | Measures the OpenAPI specs in the config against the HTTP exchanges recorded in a run. |

Run `autometa <command> --help` for the options of each one. An unknown option or a missing argument exits with code `2`.

The [CLI reference](https://bendat.github.io/autometa/docs/reference/technical/cli) lists every command, option, output format and exit code. The [Configuration reference](https://bendat.github.io/autometa/docs/reference/technical/configuration) covers the config file the commands read.
