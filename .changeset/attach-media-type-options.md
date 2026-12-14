---
"@autometa/suite-tree": minor
"@autometa/autometa": minor
---

The world's `attach` takes an optional third argument, `attach(name, data, { mediaType?, fileName? })`. `mediaType` sets the media type the attachment is stored as, and `fileName` is the name a reporter saves it under.

Without `mediaType`, a text or bytes attachment whose name ends in a known extension takes that extension's media type: `.png`, `.jpg`/`.jpeg`, `.gif`, `.webp`, `.svg`, `.pdf`, `.json`, `.html`, `.xml`, `.csv`, `.txt`/`.log` and `.zip`. So `attach("failure-12.png", screenshot)` is `image/png` where it was `application/octet-stream`; this is a fix. Objects are still JSON whatever the name says. `AttachOptions` is exported from `@autometa/autometa` as well.
