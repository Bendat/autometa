import { EnsureError } from "@autometa/assertions";
import { columnPaths } from "@autometa/assertions/internal";

import type { Masking } from "../masking";
import { ENCODED_MEMBERS } from "../runner/redaction";
import type { Hidden } from "./masked-comparison";

/*
 * What the last pass over a failed check's words takes out (D-182). Each matcher is masked by where its values stand, and a
 * matcher that puts one somewhere unforeseen would quote it. So every value the check expected under keys a field mask
 * could name, wherever in a body the first of them stands, is taken out of the finished words too.
 */

/** A value a check expected, and the keys above it that are known. */
export interface Expected {
  readonly keys: readonly string[];
  readonly value: unknown;
}

/** The keys a `toHaveProperty` read: its path is only in the failure's words, and an array adds none. */
export function propertyKeys(error: EnsureError): readonly string[] {
  if (error.matcher !== "toHaveProperty") return [];
  const path = /roperty "([^"]*)"/.exec(error.message.split("\n\n", 1)[0] ?? "")?.[1] ?? "";
  return path.split(/[.[\]]+/).filter((segment) => segment !== "" && !/^\d+$/.test(segment));
}

/** The object or list a text writes as JSON. */
function json(text: string): object | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** The expected side of `failure`, of every failure it holds, and of `also`, as far as a mask could name it. */
export function expectedValues(failure: unknown, masking: Masking, also: readonly Expected[] = []): Hidden[] {
  const found: Hidden[] = [];
  /** A header is named by the last key, at the top of what was compared or under `headers`. */
  const namesHeader = (keys: readonly string[]): boolean => {
    const above = keys.length - 2;
    return (above < 0 || keys[above] === "headers") && masking.header(keys[keys.length - 1] ?? "") === "masked";
  };
  const open = new Set<object>();

  const collect = (value: unknown, keys: readonly string[]): void => {
    if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") {
      if (keys.length > 0 && (masking.couldHide(keys) || namesHeader(keys))) {
        found.push({ path: `$.${keys.join(".")}`, value: typeof value === "bigint" ? String(value) : value });
      }
      if (typeof value === "string" && ENCODED_MEMBERS.has(keys[keys.length - 1] ?? "")) decoded(value, keys);
      return;
    }
    if (typeof value !== "object" || value === null || open.has(value)) return;
    open.add(value);
    const under = (part: unknown, more: readonly string[] = []): void => collect(part, [...keys, ...more]);
    if (value instanceof RegExp) under(value.source);
    else if (value instanceof Date) under(Number.isNaN(value.getTime()) ? undefined : value.toISOString());
    else if (value instanceof Map) value.forEach((part, key) => under(part, typeof key === "string" ? key.split(".") : []));
    else if (value instanceof Set || Array.isArray(value)) value.forEach((part) => under(part));
    else if (typeof (value as { asymmetricMatch?: unknown }).asymmetricMatch === "function") {
      // A matcher's own members stand where it stands: its sample, or the matcher inside it.
      new Set([(value as { sample?: unknown }).sample, ...Object.values(value)]).forEach((part) => under(part));
    } else {
      Object.entries(value).forEach(([key, part]) => under(part, key.split(".")));
      const { toJSON } = value as { toJSON?: unknown };
      if (typeof toJSON === "function") under(toJSON.call(value));
    }
    open.delete(value);
  };

  /** Base64 of JSON holds its values at the same place; the text that holds them goes with them. */
  const decoded = (text: string, keys: readonly string[]): void => {
    const parsed = json(Buffer.from(text, "base64").toString("utf8"));
    if (parsed === undefined) return;
    const before = found.length;
    collect(parsed, keys);
    if (found.length > before) found.push({ path: `$.${keys.join(".")}`, value: text });
  };

  /** A failed table kept what it expected only in its words: the cells of a grid, under headings. */
  const cells = (error: EnsureError): void => {
    if (!error.matcher.includes("Table")) return;
    const rows = error.message
      .split("\n")
      // A row is followed by which one it is, such as `expected[0]`.
      .map((line) => /^\s*(?:[+-]\s+)?\|(.*)\|/.exec(line)?.[1])
      .filter((row): row is string => row !== undefined)
      .map((row) => row.split("|").map((cell) => cell.trim()));
    const [headings = [], ...body] = rows;
    body.forEach((row) =>
      row.forEach((cell, column) => {
        for (const keys of columnPaths(headings[column] ?? "")) {
          collect(cell, keys);
          const parsed = json(cell);
          if (parsed !== undefined) collect(parsed, keys);
        }
      })
    );
  };

  const visited = new Set<unknown>();
  const walk = (held: unknown): void => {
    if (typeof held !== "object" || held === null || visited.has(held)) return;
    visited.add(held);
    if (held instanceof EnsureError) {
      collect(held.expected, propertyKeys(held));
      cells(held);
    }
    Object.values(held).forEach(walk);
    // Neither is listed among an error's own values when its constructor set it.
    const { cause, errors } = held as { cause?: unknown; errors?: unknown };
    walk(cause);
    walk(errors);
  };

  walk(failure);
  also.forEach(({ value, keys }) => collect(value, keys));
  return found;
}
