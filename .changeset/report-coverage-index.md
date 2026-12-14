---
"@autometa/report": patch
---

fix(report): the Coverage tab leads with the specs the run exercised, adds an index, and drops the duplicate list

- With several coverage documents the cards are ordered by exchanges in the run (most first, ties by name), so the tab no longer opens on a spec the run never called. A spec with no exchange is named in one quiet line, "Not exercised by this run", and opens on a click. A run that exercised no spec shows every card as before.
- An index of one line, a link and the headline figure for each spec, sits above the cards when there is more than one.
- The inline "Never called:" list is gone; the ranked "Not covered yet" list is the one place the gaps are listed. Long paths wrap inside their card and cannot reach the card below.
- A never-called operation shows no status chips. A declared status that was not seen is outlined and says "not seen", so it cannot read as seen in the dark theme.
- The header shows the Autometa mark (and the report's favicon) in place of the placeholder.
- With `--project`, the overview names the groups (or modules) that had a scenario in the run under its headline, three names and a count: "In scope (30): a, b, c +27 more". The header keeps the title as given, cut with a tooltip when it is long.
