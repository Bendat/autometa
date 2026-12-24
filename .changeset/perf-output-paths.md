---
"@autometa/cli": patch
---

`autometa perf --format json:<path>` and `messages[:path]` resolve against the folder you run from, as
`autometa run` does, not the project root. The help names both formats, warnings show paths with `/`, and
a file named `..something` is kept in an example's locations while a drive's path is left out.
