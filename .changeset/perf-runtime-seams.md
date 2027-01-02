---
"@autometa/suite-tree": patch
"@autometa/executor": patch
"@autometa/cli": patch
---

Two runs of one scenario open at once in one process each conclude with their own result: a run that ends pending
while another run of the same scenario passes is reported pending, not passed. An error raised as a worker's scopes
end says which fixture or hook failed, with its message unchanged. The suite tree's shared state moves to version 2,
so a process that loads two copies of `@autometa/suite-tree` from different releases is refused with AM1021 rather
than failing a fixture's cleanup.
