# Autometa logo

Concept 1, "check-bar A": the A's crossbar is a tick that runs past the right leg. Chosen by the maintainer 2026-12-04. Kept here for reference; nothing in the docs site or packages uses these files yet.

| File | Use |
| --- | --- |
| `mark.svg` | The primary mark: white A and amber tick on an indigo tile. App icon, README, social card. |
| `favicon.svg` | The same mark with heavier strokes for 16 and 32 px (browser tab, report favicon). |
| `mark-on-light.svg` | No tile, for light backgrounds: indigo A, amber tick `#f59e0b` (the darker `#d97706` passes 3:1 on white but reads muddy; the indigo A carries the contrast). |
| `mark-on-dark.svg` | No tile, for dark backgrounds: white A, amber tick. |
| `mark-mono.svg` | One colour (`currentColor`), for docs, terminals and print. |
| `lockup-light.svg`, `lockup-dark.svg` | Mark and wordmark; "meta" takes the indigo. |
| `png/` | Raster exports: the mark at 16 to 1024 px, favicons at 16 and 32 px, the lockups at 1x and 2x (transparent background), and the untiled marks at 512 px. Regenerate with `rsvg-convert` after any change to the SVGs. |

**Colours:** indigo `#4f46e5`, amber `#fbbf24` (on indigo and dark), amber `#f59e0b` (on white), ink `#1e1b4b`, light indigo `#a5b4fc` (dark-mode "meta").

**Geometry (128 grid):** tile radius 28; A from (36.5,108) to apex (64,23) to (91.5,108), stroke 12; tick (42,80) to (56.5,92.5) to (95,55), stroke 10.5; round caps and joins. Favicon strokes are 16 and 14.

**Before release:**
- The wordmark is outlined: Inter SemiBold 46 px, tracking -1, no kerning, converted to paths with fontTools, so it renders the same everywhere and needs no font. Inter is under the SIL Open Font License, which allows its outlines in a logo.
- In the report, the tick can take the user's accent colour from the palette dropdown, with the A staying white.
- No trademark search has been done on the name or the mark.
