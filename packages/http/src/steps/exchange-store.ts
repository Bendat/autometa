import type { HTTPResponse } from "../http-response";
import type { ParsedStatus } from "./status";

export interface StoredExchange {
  readonly response: HTTPResponse<unknown>;
  readonly phrase: string;
  readonly stepText: string;
  readonly mappingName?: string;
  readonly mappingLocation?: string;
  readonly requestTarget?: string;
  readonly durationMs: number;
  readonly succeeds: ParsedStatus;
  readonly fails: ParsedStatus;
}

const exchangesByScenario = new WeakMap<object, Map<string, StoredExchange>>();

export function recordExchange(rawWorld: object, entry: StoredExchange): void {
  let byPhrase = exchangesByScenario.get(rawWorld);
  if (!byPhrase) {
    byPhrase = new Map<string, StoredExchange>();
    exchangesByScenario.set(rawWorld, byPhrase);
  }
  byPhrase.set(entry.phrase, entry);
}

export function getExchange(rawWorld: object, phrase: string): StoredExchange | undefined {
  return exchangesByScenario.get(rawWorld)?.get(phrase);
}
