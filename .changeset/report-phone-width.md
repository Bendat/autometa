---
"@autometa/report": patch
---

fix(report): keep the nav and tables readable at phone width

At 760px and below: the overview's hero stacks (with a history, the pass-rate chart had squeezed the
headline into a column one letter wide), a "Needs attention" row gives its name the full width with the
count under it, the "About this run" rows stay one line, and the tree drops tags and the mini bar so
names are readable. The desktop layout is unchanged.
