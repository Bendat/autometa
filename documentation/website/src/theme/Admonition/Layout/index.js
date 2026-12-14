import React from "react";
import clsx from "clsx";

import styles from "./styles.module.css";

// Swizzled from @docusaurus/theme-classic (Admonition/Layout), ejected. What changed: no icon, no
// upper-casing, and a `data-kind` that folds the five Docusaurus types into the two the site has: a note
// (an aside) and a caution (something that loses data, leaks a secret or fails CI). See the design notes
// in `src/css/custom.css`.
const CAUTION_TYPES = new Set(["caution", "warning", "danger"]);

export default function AdmonitionLayout({ type, title, children, className, id }) {
  const kind = CAUTION_TYPES.has(type) ? "caution" : "note";
  return (
    <div
      id={id}
      data-kind={kind}
      className={clsx(
        // The stable class names Docusaurus gives every admonition, so a reader's custom CSS still matches.
        "theme-admonition",
        `theme-admonition-${type}`,
        styles.admonition,
        className,
      )}
    >
      {title ? <div className={styles.title}>{title}</div> : null}
      {children ? <div className={styles.content}>{children}</div> : null}
    </div>
  );
}
