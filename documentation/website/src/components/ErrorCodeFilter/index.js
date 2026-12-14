import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import styles from "./styles.module.css";

const INDEX_HEADING_ID = "code-index";

// A word like "am25" or "am2101" is the start of a code: it matches the codes that begin with it, not every
// section that happens to mention that range. Any other word matches the code's whole section.
const CODE_PREFIX = /^am\d*$/;

/** The text of a code's section: from its heading up to the next h2 or h3. */
function sectionText(heading) {
  const parts = [heading.textContent ?? ""];
  for (let node = heading.nextElementSibling; node && !/^H[23]$/.test(node.tagName); node = node.nextElementSibling) {
    parts.push(node.textContent ?? "");
  }
  return parts.join(" ").toLowerCase();
}

/** One entry per row of the index table: the row, and everything a reader might type to find it. */
function readIndex(heading) {
  const table = heading.parentElement?.querySelector(`#${INDEX_HEADING_ID} ~ table`);
  if (!table) return [];
  return Array.from(table.querySelectorAll("tbody tr")).map((row) => {
    const href = row.querySelector("a")?.getAttribute("href") ?? "";
    const target = href.startsWith("#") ? document.getElementById(href.slice(1)) : null;
    return {
      row,
      code: (row.querySelector("td")?.textContent ?? "").trim().toLowerCase(),
      haystack: `${row.textContent ?? ""} ${target ? sectionText(target) : ""}`.toLowerCase(),
    };
  });
}

/**
 * A filter box for the error-codes page. It sits above the code index and hides the rows that do not match
 * what was typed: the start of a code ("AM25"), or any word a code's section uses ("quarantine"). It only toggles rows, so
 * every anchor on the page stays where it was.
 */
export default function ErrorCodeFilter() {
  const [host, setHost] = useState(null);
  const [query, setQuery] = useState("");
  const [count, setCount] = useState(null);
  const entries = useRef(null);

  useEffect(() => {
    const heading = document.getElementById(INDEX_HEADING_ID);
    if (!heading) return undefined;
    const slot = document.createElement("div");
    heading.after(slot);
    setHost(slot);
    return () => {
      for (const entry of entries.current ?? []) entry.row.hidden = false;
      entries.current = null;
      slot.remove();
    };
  }, []);

  useEffect(() => {
    if (!host) return;
    const heading = document.getElementById(INDEX_HEADING_ID);
    if (!heading) return;
    entries.current ??= readIndex(heading);
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const { row, code, haystack } of entries.current) {
      const match = words.every((word) => (CODE_PREFIX.test(word) ? code.startsWith(word) : haystack.includes(word)));
      row.hidden = !match;
      if (match) shown += 1;
    }
    setCount({ shown, total: entries.current.length });
  }, [host, query]);

  if (!host) return null;
  const filtering = query.trim() !== "";
  return createPortal(
    <div className={styles.filter} role="search">
      <label className={styles.label} htmlFor="error-code-filter">
        Filter the index
      </label>
      <input
        id="error-code-filter"
        className={styles.input}
        type="search"
        value={query}
        placeholder="AM25, or a word such as “quarantine”"
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => setQuery(event.target.value)}
      />
      <p className={styles.count} aria-live="polite">
        {count && filtering
          ? count.shown === 0
            ? "No code matches."
            : `${count.shown} of ${count.total} codes`
          : ""}
      </p>
    </div>,
    host,
  );
}
