/**
 * W3C Trace Context (`traceparent`) and Baggage, written and read by hand: the two formats are a few lines each, and a
 * test client needs no SDK to speak them.
 */
import { randomBytes } from "node:crypto";

/** Where a request is in a trace. */
export interface TraceContext {
  /** 32 lower-case hex digits, never all zero. */
  readonly traceId: string;
  /** 16 lower-case hex digits, never all zero: the id of this request, which the server's spans name as their parent. */
  readonly spanId: string;
  /** The sampled flag: whether the services should record the request. */
  readonly sampled: boolean;
}

const randomHex = (bytes: number): string => {
  const hex = randomBytes(bytes).toString("hex");
  // All zero is the one value the specification refuses.
  return /^0+$/.test(hex) ? randomHex(bytes) : hex;
};

/** A new trace id: 128 random bits. */
export const newTraceId = (): string => randomHex(16);

/** A new span id: 64 random bits. */
export const newSpanId = (): string => randomHex(8);

/** The `traceparent` header of a request, version `00`. */
export const formatTraceparent = ({ traceId, spanId, sampled }: TraceContext): string =>
  `00-${traceId}-${spanId}-${sampled ? "01" : "00"}`;

const TRACEPARENT = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})(-.*)?$/;

/**
 * The ids of a `traceparent` header, or `undefined` when it is not one a server would read. A version after `00` is read
 * by its first four fields, as the specification asks.
 */
export function parseTraceparent(value: string): TraceContext | undefined {
  const match = TRACEPARENT.exec(value.trim());
  if (!match) {
    return undefined;
  }
  const [, version, traceId, spanId, flags, more] = match as unknown as [string, string, string, string, string, string?];
  if (version === "ff" || (version === "00" && more !== undefined) || /^0+$/.test(traceId) || /^0+$/.test(spanId)) {
    return undefined;
  }
  return { traceId, spanId, sampled: (Number.parseInt(flags, 16) & 1) === 1 };
}

const MAX_MEMBERS = 64;
const MAX_BYTES = 8192;

/**
 * A `baggage` header with `members` added to what is there, their values percent-encoded. A key that is there is not
 * added again, and a member that would pass the W3C limits (64 members, 8192 bytes) is left out. `undefined` when there
 * is nothing to send.
 */
export function appendBaggage(existing: string | undefined, members: Readonly<Record<string, string>>): string | undefined {
  const present = existing === undefined || existing.trim() === "" ? [] : existing.split(",");
  const keys = new Set(present.map((member) => member.split("=")[0]?.trim()));
  let header = existing === undefined || existing.trim() === "" ? "" : existing;
  let count = present.length;
  for (const [key, value] of Object.entries(members)) {
    if (keys.has(key)) {
      continue;
    }
    const next = `${header === "" ? "" : `${header},`}${key}=${encodeURIComponent(value)}`;
    if (count + 1 > MAX_MEMBERS || Buffer.byteLength(next) > MAX_BYTES) {
      continue;
    }
    header = next;
    count += 1;
  }
  return header === "" ? undefined : header;
}
