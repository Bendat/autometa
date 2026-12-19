---
"@autometa/http": patch
---

A failing technical HTTP step's `Step definition` frame names the step that matched. The built `@autometa/http/steps` entry carried source maps that were off by a few dozen lines, so the frame pointed at a neighbouring `Then`; the package now builds without Rollup's tree-shaking pass, which wrote them wrongly.
