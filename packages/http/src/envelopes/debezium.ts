import { isPlainObject, readJsonBody, refuse, resolveMessage } from "./payload";
import { EnvelopeError } from "./errors";
import type { Delivery, Envelope, Message } from "./types";

/**
 * The value of a Debezium change event, as the MySQL connector writes it: the row before and after, where it came from,
 * what happened, and when the connector saw it.
 */
export interface DebeziumChange {
  /** `c` create, `u` update, `d` delete, `r` snapshot read, `t` truncate. */
  readonly op: "c" | "u" | "d" | "r" | "t";
  /** The row before the change: `null` for a create and a snapshot read. Written as `null` when left out. */
  readonly before?: Readonly<Record<string, unknown>> | null;
  /** The row after the change: `null` for a delete. Written as `null` when left out. */
  readonly after?: Readonly<Record<string, unknown>> | null;
  /** The connector, database, table and binlog position (`file`, `pos`, `row`) the change came from. */
  readonly source: Readonly<Record<string, unknown>>;
  /** When the connector processed the change, in milliseconds since the epoch. The message's time when left out. */
  readonly ts_ms?: number;
  readonly [other: string]: unknown;
}

const NAME = "debezium";
const OPS = new Set(["c", "u", "d", "r", "t"]);
const EXPECTED = "a change event with an 'op' (c, u, d, r or t) and a 'source' object";

/**
 * A Debezium change event as a payload: `{ before, after, source, op, ts_ms }`, the value of a change event of the
 * Debezium connector for MySQL ("Change events", Debezium documentation 3.7). It has no headers and no wire framing of
 * its own, so it is used inside a delivery, with {@link nest}: `nest(pubsubPush({ subscription }), debezium())` is a
 * Debezium change inside a Pub/Sub push.
 *
 * `wrap` writes `before` and `after` as `null` when the change leaves them out, as Debezium does for a create and a
 * delete, and takes `ts_ms` from the message's time when the change has none. `unwrap` reads the value as it is, and
 * also the form a JSON converter writes with schemas enabled, `{ schema, payload }`.
 *
 * @example
 * ```ts
 * import { debezium, nest, pubsubPush } from "@autometa/http/envelopes";
 *
 * const delivery = nest(pubsubPush({ subscription: "projects/cafe/subscriptions/orders" }), debezium());
 * const wire = delivery.wrap({ payload: { op: "c", after: { drink: "latte" }, source: { table: "orders" } } });
 * ```
 */
export function debezium(): Envelope<DebeziumChange> {
  return {
    name: NAME,
    wrap(message: Message<DebeziumChange>): Delivery {
      const resolved = resolveMessage(message);
      const change: unknown = resolved.payload;
      if (!isPlainObject(change)) {
        throw new EnvelopeError(NAME, `the payload must be a change with an 'op' and a 'source', and it is ${typeof change}`);
      }
      if (typeof change.op !== "string" || !OPS.has(change.op)) {
        throw new EnvelopeError(NAME, `op ${JSON.stringify(change.op)} is not one Debezium writes (c, u, d, r or t)`);
      }
      if (!isPlainObject(change.source)) {
        throw new EnvelopeError(NAME, "the change has no 'source' object (the connector, database, table and binlog position)");
      }
      return {
        body: {
          before: null,
          after: null,
          ...change,
          ts_ms: typeof change.ts_ms === "number" ? change.ts_ms : Date.parse(resolved.time),
        },
      };
    },
    unwrap(delivery: Delivery): Message<DebeziumChange> {
      let body = readJsonBody(delivery.body);
      if (isPlainObject(body) && "schema" in body && isPlainObject(body.payload)) body = body.payload;
      if (!isPlainObject(body) || typeof body.op !== "string" || !OPS.has(body.op) || !isPlainObject(body.source)) {
        return refuse(NAME, EXPECTED, readJsonBody(delivery.body) === undefined ? delivery : { body });
      }
      return { payload: body as DebeziumChange };
    },
  };
}
