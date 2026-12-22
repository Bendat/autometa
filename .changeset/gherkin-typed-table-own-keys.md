---
"@autometa/gherkin": patch
---

A typed table's `column(key)` and `hashesBy(key)` read only a row's own keys. A key the row leaves out (`#notpresent`) that is also a name on `Object.prototype`, such as `constructor`, `toString` or `__proto__`, now reads as `undefined`, as any other absent key does, and not as the object's inherited member. A declared column called `__proto__` keeps its value.
