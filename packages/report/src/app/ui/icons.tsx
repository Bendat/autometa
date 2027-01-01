// A small icon set drawn for the report: a 16 px grid, a 1.5 px stroke, `currentColor`. No dependency.
import type { ComponentChildren } from "preact";

import { STATUS_LABEL } from "../format.js";
import type { Status } from "../../model/types.js";

const PATHS: Record<string, string> = {
  chevron: "M6 4l4 4-4 4",
  check: "M3 8.5l3.2 3.2L13 4.8",
  search: "M7 12.5A5.5 5.5 0 1 0 7 1.5a5.5 5.5 0 0 0 0 11zM11 11l3.5 3.5",
  filter: "M2 4h12M4.5 8h7M7 12h2",
  copy: "M5.5 5.5h7v8h-7zM3.5 10.5v-8h7",
  external: "M9 2.5h4.5V7M13.5 2.5L7.5 8.5M12 9.5v4H2.5V4h4",
  sun: "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1M12 12l1 1M3 13l1-1M12 4l1-1",
  moon: "M13.5 9.5A5.5 5.5 0 0 1 6.5 2.5a5.5 5.5 0 1 0 7 7z",
  density: "M8 1.5v4M6 3.5l2 2 2-2M8 14.5v-4M6 12.5l2-2 2 2M2.5 8h11",
  comfort: "M8 5.5v-4M6 3.5l2-2 2 2M8 10.5v4M6 12.5l2 2 2-2M2.5 8h11",
  arrow: "M3 8h10M9 4l4 4-4 4",
  retry: "M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3",
  quarantine: "M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM3.8 3.8l8.4 8.4",
  flaky: "M2 10.5l2.5-5.5 3 6.5 2.5-6.5 3.5 5.5",
};

export function Icon({
  name,
  size = 16,
  label,
}: {
  name: string;
  size?: number;
  label?: string;
}) {
  return (
    <svg
      class="ico"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : "true"}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/**
 * Status marks differ by shape as well as colour. The three no-verdict statuses share one colour
 * (the hue of "we do not know") and differ by shape: a question mark, an exclamation mark, a
 * mostly-filled meter.
 */
const INNER: Record<Status, ComponentChildren> = {
  passed: (
    <path d="M5 8.2l2 2 4-4.2" stroke="var(--on-status)" stroke-width="1.7" />
  ),
  failed: (
    <path
      d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8"
      stroke="var(--on-status)"
      stroke-width="1.7"
    />
  ),
  pending: <path d="M8 4.8V8l2 1.3" stroke-width="1.5" />,
  skipped: null,
  unknown: null,
  // The terminal's mark for a held scenario, `◇`: no circle around it.
  held: <path d="M8 1.8L14.2 8 8 14.2 1.8 8Z" stroke-width="1.5" />,
  inconclusive: (
    <path
      d="M6.3 6.3a1.8 1.8 0 1 1 2.4 1.7c-.5.2-.7.6-.7 1.1M8 11.2v.1"
      stroke-width="1.5"
    />
  ),
  "judge-error": <path d="M8 4.6v4M8 11.2v.1" stroke-width="1.6" />,
  "budget-exceeded": (
    <path d="M8 8V3.7A4.3 4.3 0 1 1 3.7 8Z" fill="currentColor" stroke="none" />
  ),
};

export function StatusMark({
  status,
  size = 16,
  label = true,
  running,
}: {
  status: Status;
  size?: number;
  label?: boolean;
  running?: boolean;
}) {
  const filled = status === "passed" || status === "failed";
  const dashed = status === "skipped" || status === "unknown";
  return (
    <svg
      class={`mark m-${status}${running ? " running" : ""}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-linecap="round"
      stroke-linejoin="round"
      role={label ? "img" : undefined}
      aria-label={label ? STATUS_LABEL[status] : undefined}
      aria-hidden={label ? undefined : "true"}
    >
      {status === "held" ? null : filled ? (
        <circle cx="8" cy="8" r="7" fill="currentColor" stroke="none" />
      ) : dashed ? (
        <circle
          cx="8"
          cy="8"
          r="6"
          stroke-width="1.5"
          stroke-dasharray="2.2 2.2"
        />
      ) : (
        <circle cx="8" cy="8" r="6.25" stroke-width="1.5" />
      )}
      {INNER[status]}
    </svg>
  );
}

/** A step that passed and still has something worth a look: an exclamation mark in the pending colour. */
export const FlagMark = ({ size = 16 }: { size?: number }) => (
  <svg
    class="mark m-pending"
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-linecap="round"
    aria-hidden="true"
  >
    <circle cx="8" cy="8" r="6.25" stroke-width="1.5" />
    <path d="M8 4.6v4M8 11.2v.1" stroke-width="1.6" />
  </svg>
);
