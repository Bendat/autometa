/**
 * How early a real timer can seem to fire when it is measured with `performance.now()` or `Date.now()`: Node rounds a
 * timer's delay to the millisecond, and the clock it is read on has finer precision, so a load of 3300 ms can read
 * 3299.9. A lower bound on real time keeps this much; a fake clock needs none.
 */
export const TIMER_SLACK_MS = 5;
