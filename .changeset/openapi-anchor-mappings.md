---
"@autometa/openapi": patch
---

Fix `$anchor` references across files. A `discriminator.mapping` value (or a `$ref`) such as `#cat`, written in a schema that is taken from another file, no longer loses its target when the file is dropped: the schema that declares the anchor is moved into `components.schemas` with it, and the reference points there. An anchor declared in an external file that is a whole OpenAPI document (under `components.schemas`) is now found. A `$ref` to an anchor in another file (`./models.yaml#cat`) is now supported, as the mapping value already was; an anchor the file does not declare is `AM4405`, naming the file.
