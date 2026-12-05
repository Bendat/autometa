import { TimeConversion, type Duration, type Timestamp } from "@cucumber/messages";

/** Milliseconds since the epoch, possibly fractional, as a Messages timestamp. */
export function toTimestamp(milliseconds: number): Timestamp {
  const seconds = Math.floor(milliseconds / 1000);
  const nanos = Math.round((milliseconds - seconds * 1000) * 1_000_000);
  return nanos >= 1_000_000_000
    ? { seconds: seconds + 1, nanos: nanos - 1_000_000_000 }
    : { seconds, nanos };
}

export function toDuration(milliseconds: number): Duration {
  return TimeConversion.millisecondsToDuration(Math.max(0, milliseconds));
}
