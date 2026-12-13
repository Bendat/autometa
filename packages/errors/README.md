# @autometa/errors

Robust error primitives used across the Autometa ecosystem.

## Installation

```bash
pnpm add @autometa/errors
```

## Usage

```ts
import {
	AutomationError,
	formatErrorCauses,
	formatErrorTree,
	printErrorTree,
	raise,
	safe,
	safeAsync,
} from "@autometa/errors";

function loadConfig(path: string) {
	const result = safe(() => readFileSync(path, "utf8"));
	if (!result.ok) {
			raise("Failed to load configuration", { cause: result.error });
	}
	return result.value;
}

try {
	loadConfig("./app.json");
} catch (error) {
	const automation = AutomationError.wrap(error);
	console.error(formatErrorCauses(automation, { includeStack: false }));
	printErrorTree(automation, { includeStack: false });
}
```

A diagnostic carries a code and is caught by shape:

```ts
import { DiagnosticError, isDiagnosticError } from "@autometa/errors";

try {
	throw new DiagnosticError("AM2507", "Two scopes are called \"shop\".", { exitCode: 3 });
} catch (error) {
	if (isDiagnosticError(error)) {
		console.error(error.message); // AM2507: Two scopes are called "shop".
		console.error(error.detail); // Two scopes are called "shop".
		console.error(error.docs); // https://bendat.github.io/autometa/docs/reference/error-codes#am2507
	}
}
```

## API highlights

- `DiagnosticError` – the error for Autometa being used or set up wrongly: a code (`AM2507`), the message `AM2507: text`, `detail` (the text without the code), `docs` (the code's section in the error-code reference), and `exitCode` when it stops a command. `isDiagnosticError(value)` recognises one by shape, across two copies of the package. `formatDiagnosticError` gives the lines a command prints, and `formatDiagnostic` the line of a finding (`AM1004 error: text`). See [What an error carries](https://bendat.github.io/autometa/docs/reference/error-codes#what-an-error-carries).
- `AutomationError` – first-class error base with helpers to detect (`isAutomationError`) and wrap unknown values (`wrap`).
- `raise` – construct and throw `AutomationError` or custom subclasses (legacy constructors supported) with optional nested causes.
- `safe`/`safeAsync` – execute functions, capturing failures as `AutomationError` instances while returning a discriminated union result.
- `formatErrorCauses` – produce readable multi-line descriptions of error chains with configurable stack inclusion and depth limits.
- `formatErrorTree` / `printErrorTree` – pretty-print error causes as an indented tree, ideal for console or structured logs.
- `isFrameworkStackFile` – from the Node-only subpath `@autometa/errors/node`, not the main entry. It tells whether a stack frame's file belongs to Node or to Autometa, so a failure report can point at the user's own code. A package whose `package.json` is `"private": true` is never the framework, so the examples and conformance projects count as projects. The main entry stays free of Node built-ins, which lets `@autometa/project/pure` run in a browser.

  ```ts
  import { isFrameworkStackFile } from "@autometa/errors/node";

  isFrameworkStackFile("/work/app/node_modules/@autometa/env/dist/index.js"); // true
  isFrameworkStackFile("/work/app/steps/shop.steps.ts"); // false
  ```