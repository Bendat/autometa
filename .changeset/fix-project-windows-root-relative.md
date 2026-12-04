---
"@autometa/project": patch
---

Fix Windows root-relative paths in the pure core. A root-relative path such as `/repo/src/shop` (or `\repo\src\shop`) now takes the drive of a Windows project root, so with a root of `C:/repo` it resolves to `C:/repo/src/shop` and matches the files under it. Before, it never matched, so group roots written root-relative were skipped.
