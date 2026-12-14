---
"@autometa/report": minor
---

feat(report): the Coverage tab shows a large spec by area, ranked by need

A spec with 20 operations or more is no longer one long list. The tab leads with the figure for the areas the run touched (`37 of the 68 operations in the areas this run touched were called`) and the whole API on a quieter line, with a trend from the history and the change since the last run.

- **Areas.** Operations are grouped by tag when the spec's tags mean something (three or more tags, most operations tagged, no tag on more than half of them), and by the first two segments of the path otherwise; the column says which (`Area (by tag)`, `Area (by path)`). A spec's `x-tagGroups` name the group of each tag. An operation with several tags is under each and counts once.
- **Ranked by need.** Touched areas with gaps first, least covered at the top; complete areas in one line; untouched areas folded. A collapsed row gives the count, a bar and the gap in words, with a heat strip on hover; an open row gives the status classes (2xx, 4xx, 5xx) seen against declared, a legend, and each operation with its status chips and the calls it got.
- **Search and methods.** A search box and one Filter control, and a button for each HTTP method that is both the chart (its share called) and the filter, with reads against writes. A finding's link opens the operation's area.
- **The trend** reads the history. A history line now keeps, for each coverage document, the operations called in the touched areas over the operations of those areas (`coverage`, optional: a line without it still reads, and there is no trend until two runs have it).
- **Chips.** A declared status the run did not see is a dashed grey chip named "404 not seen" in its title and label; the words are said once in the legend and not printed on every chip. This applies to a small spec's list too.
- **Phones.** The page's tab row takes its own line and scrolls inside it, and the rows of the list of a small spec stack and drop the calls and scenarios columns, so nothing makes the page scroll sideways.

A smaller spec keeps today's list. The coverage document carries the spec's `x-tagGroups` since `@autometa/openapi` now writes them; the report reads a document that has none as before.
