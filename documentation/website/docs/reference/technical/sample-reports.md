---
title: "Sample reports"
sidebar_label: "Sample reports"
description: "Open an Autometa Report made from a real run of the café example, rebuilt on every merge."
slug: /reference/technical/sample-reports
---

# Sample reports

These are [Autometa Report](./report.md) files made from real runs of the example projects in the Autometa repository. They come from the latest `main` and are rebuilt on every merge, so they can show something newer than the release you have installed.

## The café

[Open the café report](pathname:///reports/cafe/)

A run of `examples/cafe-guide`, the project the [café guide](../../guide/part-1/the-cafe.md) builds, on the standalone runtime. The run passes, and not every scenario in it is green:

| Scenario | In the report | Why |
| --- | --- | --- |
| The loyalty service is slow to wake | passed on retry | The service answers 503 the first time, and the scenario passes on a retry. |
| Paying with a voucher | held | The café answers 501 to a voucher, and a [quarantine](../../how-to/running/quarantine-a-scenario.md) entry holds the failure. |
| Paying with a gift card | pending | A step ends the scenario with `skip`. |

What to look at:

- **Groups and modules**: the overview and the **Features** tab follow the project's tree. The tree opens on what did not pass; **Show all** lists the rest.
- **A failure**: open *Paying with a voucher* for the assertion, the source line and the HTTP exchange.
- **Timeline**: beside **Steps** on a scenario with more than one step or request, such as *Paying with a voucher*.
- **Coverage**: which operations of the café's OpenAPI document the run called, and which statuses it saw.

A sample report holds one run, so it shows no [trends](./report.md#history-and-trends).
