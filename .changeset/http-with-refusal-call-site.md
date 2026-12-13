---
"@autometa/http": patch
---

An unknown key given to `pack.with(...)` on a pack from `defineHttpSteps` is refused at the line that makes the copy, not the line that defined the pack. The AM4501 message names the calling file and line, as the tier-1 `httpSteps.with(...)` refusal already did. The steps the copy registers keep the definition's source, where the mapping is written.
