/** A duration as people read it: `840 µs`, `12.4 ms`, `1.32 s`. */
export const formatMs = (ms: number | undefined): string => {
  if (ms === undefined) return "-";
  if (ms < 1) return `${Math.round(ms * 1000)} µs`;
  if (ms < 1000) return `${ms < 100 ? ms.toFixed(1) : Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
};
