---
"@autometa/scopes": patch
"@autometa/cli": patch
"@autometa/vitest-plugins": patch
---

Equal-rank step definitions now keep registration order when scoped steps are sorted. Previously the tie was broken by comparing the `step-<n>` ids as strings, so `step-10` sorted before `step-9` and the winning definition depended on how many steps had been registered before it. `@autometa/scopes` exports `orderByRankThenRegistration` for this.
