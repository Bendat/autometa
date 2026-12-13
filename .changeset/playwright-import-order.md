---
"@autometa/playwright-loader": patch
---

The features a Playwright spec file imports are now declared, listed and run in the order the file imports them. Each feature's load used to start on its own, so a feature whose step files loaded quickly could be declared before an earlier import. The loader now loads them one after another.
