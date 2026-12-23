---
"@autometa/executor": patch
---

Two runs of one scenario that are open at once in one process each conclude with their own result: a run that ends
pending while another run of the same scenario passes is reported pending, not passed. A runtime that registers tests
can now be told each scenario's compiled id and tags as it registers it (internal, optional).
