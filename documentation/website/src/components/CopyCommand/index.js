import React, { useEffect, useRef, useState } from "react";

import styles from "./styles.module.css";

/** A one-line command with a copy button, for the landing page. */
export default function CopyCommand({ command }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
    } catch {
      return;
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className={styles.command}>
      <code className={styles.text}>{command}</code>
      <button type="button" className={styles.copy} onClick={copy} aria-label={`Copy: ${command}`}>
        {copied ? "Copied" : "Copy"}
      </button>
      <span className={styles.status} role="status">
        {copied ? "Copied to the clipboard" : ""}
      </span>
    </div>
  );
}
