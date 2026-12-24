---
"@autometa/report": minor
---

The Load tab says what makes a step's slow iterations slow (D-216). A bar of a step's chart reads its iterations'
mean time per part, each operation the step called and the time outside requests, on hover, on focus and in its
label. Under a step's chart, and under a step that failed or is flagged, two bars on one time scale compare the
typical iterations (p40 to p60) with the slowest 5%, or with those over the bound: one colour per part, each part
named with its time, and outside requests hatched. They are left out when the two mixes match.
