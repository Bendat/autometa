---
"@autometa/cli": minor
---

In a load, each virtual user has its own `vu` fixtures: one user signs in once and keeps the session for its iterations,
in each worker process and in each load group. They are torn down when the load ends or is stopped. The smoke pass is a
user of its own.
