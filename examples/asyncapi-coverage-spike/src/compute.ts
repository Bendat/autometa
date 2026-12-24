/*
 * THROWAWAY spike. AsyncAPI coverage from message records, in the conventions of `@autometa/openapi`'s
 * `computeCoverage` (measures as covered/total/percent, items in the spec's order, findings that name scenarios and
 * steps, records of another spec version skipped, never mixed) plus `kind: "asyncapi"` (Q-196's `kind`).
 */
import type { Action, AsyncApiModel } from "./model";
import type { PayloadIssue } from "./match";
import type { MessageRecord } from "./record";

export interface Scenario {
  readonly name: string;
  readonly uri?: string;
}

export interface Observation {
  readonly record: MessageRecord;
  readonly scenario?: Scenario;
}

export interface Measure {
  readonly covered: number;
  readonly total: number;
  readonly percent: number | null;
}

const measure = (covered: number, total: number): Measure => ({
  covered,
  total,
  percent: total === 0 ? null : Math.round((covered / total) * 1000) / 10,
});

export interface MessageCoverage {
  readonly id: string;
  readonly name?: string;
  readonly seen: number;
  /** Of those seen, how many had a payload checked and how many of those did not fit. */
  readonly checked: number;
  readonly invalid: number;
  readonly scenarios: readonly Scenario[];
}

export type OperationState = "full" | "partial" | "not-exercised";

export interface OperationCoverage {
  readonly id: string;
  readonly action: Action;
  readonly state: OperationState;
  readonly messages: readonly MessageCoverage[];
  /** Present on a request/reply operation: the reply's messages. */
  readonly reply?: { readonly channelId: string; readonly messages: readonly MessageCoverage[] };
}

export interface ChannelCoverage {
  readonly id: string;
  readonly address: string | null;
  readonly protocols: readonly string[];
  readonly tags: readonly string[];
  readonly used: boolean;
  readonly operations: readonly OperationCoverage[];
}

interface Refs {
  readonly records: number;
  readonly scenarios: readonly Scenario[];
  readonly steps: readonly string[];
}

export type Finding =
  | ({ readonly kind: "undeclared-channel"; readonly direction: "sent" | "received"; readonly protocol: string; readonly destination: string; readonly addressless?: readonly string[] } & Refs)
  | ({ readonly kind: "undeclared-direction"; readonly channelId: string; readonly action: Action } & Refs)
  | ({ readonly kind: "undeclared-message"; readonly channelId: string; readonly action: Action } & Refs)
  | ({ readonly kind: "unidentified-message"; readonly channelId: string; readonly candidates: readonly string[] } & Refs)
  | ({ readonly kind: "invalid-payload"; readonly channelId: string; readonly messageId: string; readonly issues: readonly (PayloadIssue & { readonly count: number })[] } & Refs)
  | ({ readonly kind: "ambiguous"; readonly channelId: string; readonly between: { readonly channels?: readonly string[]; readonly operations?: readonly string[]; readonly messages?: readonly string[] } } & Refs)
  | ({ readonly kind: "missing-correlation-id"; readonly channelId: string; readonly messageId: string; readonly location: string } & Refs);

export interface AsyncApiCoverage {
  readonly version: 1;
  readonly kind: "asyncapi";
  readonly spec: { readonly name: string; readonly hash: string; readonly declaredVersion: string; readonly title: string; readonly version: string };
  readonly perspective: "application" | "client";
  readonly inputs: { readonly records: number; readonly scenarios: number; readonly sent: number; readonly received: number };
  readonly measures: {
    readonly channels: Measure;
    readonly operations: Measure;
    /** Each (operation, declared message) pair, reply messages included. */
    readonly messages: Measure;
    /** Not a coverage share: of the messages whose payload could be checked, how many fit. */
    readonly payloads: { readonly checked: number; readonly valid: number; readonly notChecked: number };
  };
  readonly channels: readonly ChannelCoverage[];
  readonly findings: readonly Finding[];
  readonly skipped: { readonly otherSpecs: number; readonly withoutSpec: number };
}

const scenarioKey = (s: Scenario): string => `${s.uri ?? ""}\u0000${s.name}`;

class Tally {
  records = 0;
  private readonly scenarioMap = new Map<string, Scenario>();
  private readonly stepSet = new Set<string>();
  add(o: Observation): void {
    this.records += 1;
    if (o.scenario) this.scenarioMap.set(scenarioKey(o.scenario), o.scenario);
    if (o.record.step) this.stepSet.add(`${o.record.step.keyword} ${o.record.step.text}`);
  }
  scenarios(): Scenario[] {
    return [...this.scenarioMap.values()].sort((a, b) => scenarioKey(a).localeCompare(scenarioKey(b)));
  }
  refs(): Refs {
    return { records: this.records, scenarios: this.scenarios(), steps: [...this.stepSet].sort() };
  }
}

export function computeAsyncApiCoverage(
  model: AsyncApiModel,
  name: string,
  observations: readonly Observation[],
  perspective: "application" | "client" = "application"
): AsyncApiCoverage {
  const seen = new Map<string, { tally: Tally; checked: number; invalid: number }>(); // operation|message|reply
  const findings = new Map<string, { make: (refs: Refs) => Finding; tally: Tally; issues?: Map<string, PayloadIssue & { count: number }> }>();
  const scenarios = new Set<string>();
  let counted = 0;
  let sent = 0;
  let otherSpecs = 0;
  let withoutSpec = 0;

  const finding = (key: string, make: (refs: Refs) => Finding, o: Observation) => {
    const entry = findings.get(key) ?? { make, tally: new Tally() };
    entry.tally.add(o);
    findings.set(key, entry);
    return entry;
  };

  for (const o of observations) {
    const r = o.record;
    if (r.specHash === undefined) { withoutSpec += 1; continue; }
    if (r.specHash !== model.hash) { otherSpecs += 1; continue; }
    counted += 1;
    if (r.direction === "sent") sent += 1;
    if (o.scenario) scenarios.add(scenarioKey(o.scenario));
    const channelId = r.channelId ?? "";
    switch (r.match) {
      case "undeclared-channel":
        finding(`uc|${r.direction}|${r.protocol}|${r.destination}`, (refs) => ({ kind: "undeclared-channel", direction: r.direction, protocol: r.protocol, destination: r.destination ?? "", ...(r.addressless ? { addressless: r.addressless } : {}), ...refs }), o);
        continue;
      case "undeclared-direction":
      case "undeclared-message":
        finding(`${r.match}|${channelId}|${r.action}`, (refs) => ({ kind: r.match as "undeclared-direction", channelId, action: r.action as Action, ...refs }), o);
        continue;
      case "unidentified-message":
        finding(`um|${channelId}`, (refs) => ({ kind: "unidentified-message", channelId, candidates: r.ambiguous?.messages ?? [], ...refs }), o);
        continue;
      default:
        break;
    }
    for (const operationId of r.operationIds ?? []) {
      const key = `${operationId}|${r.messageId}|${r.reply ? "reply" : ""}`;
      const entry = seen.get(key) ?? { tally: new Tally(), checked: 0, invalid: 0 };
      entry.tally.add(o);
      if (r.payload.checked) {
        entry.checked += 1;
        if (!r.payload.valid) entry.invalid += 1;
      }
      seen.set(key, entry);
    }
    if (r.payload.checked && !r.payload.valid) {
      const entry = finding(`ip|${channelId}|${r.messageId}`, (refs) => ({ kind: "invalid-payload", channelId, messageId: r.messageId ?? "", issues: [], ...refs }), o);
      entry.issues ??= new Map();
      for (const issue of r.payload.issues) {
        const k = `${issue.path}|${issue.keyword}|${issue.property ?? ""}`;
        const existing = entry.issues.get(k);
        if (existing) existing.count += 1;
        else entry.issues.set(k, { ...issue, count: 1 });
      }
    }
    if (r.ambiguous) {
      finding(`amb|${channelId}|${JSON.stringify(r.ambiguous)}`, (refs) => ({ kind: "ambiguous", channelId, between: r.ambiguous!, ...refs }), o);
    }
    if (r.correlationId && !r.correlationId.present) {
      finding(`cid|${channelId}|${r.messageId}`, (refs) => ({ kind: "missing-correlation-id", channelId, messageId: r.messageId ?? "", location: r.correlationId!.location, ...refs }), o);
    }
  }

  let operationsCovered = 0;
  let pairsCovered = 0;
  let pairsTotal = 0;
  let payloadsChecked = 0;
  let payloadsValid = 0;
  const messageCoverage = (operationId: string, channelId: string, messageIds: readonly string[], reply: boolean): MessageCoverage[] => {
    const channel = model.channels.find((c) => c.id === channelId);
    return messageIds.map((id) => {
      const entry = seen.get(`${operationId}|${id}|${reply ? "reply" : ""}`);
      const message = channel?.messages.find((m) => m.id === id);
      pairsTotal += 1;
      if (entry) {
        pairsCovered += 1;
        payloadsChecked += entry.checked;
        payloadsValid += entry.checked - entry.invalid;
      }
      return {
        id,
        ...(message?.name !== undefined ? { name: message.name } : {}),
        seen: entry?.tally.records ?? 0,
        checked: entry?.checked ?? 0,
        invalid: entry?.invalid ?? 0,
        scenarios: entry?.tally.scenarios() ?? [],
      };
    });
  };

  const channels: ChannelCoverage[] = model.channels.map((channel) => {
    const operations: OperationCoverage[] = model.operations
      .filter((operation) => operation.channelId === channel.id)
      .map((operation) => {
        const messages = messageCoverage(operation.id, channel.id, operation.messageIds, false);
        const reply = operation.reply
          ? { channelId: operation.reply.channelId, messages: messageCoverage(operation.id, operation.reply.channelId, operation.reply.messageIds, true) }
          : undefined;
        const all = [...messages, ...(reply?.messages ?? [])];
        const hit = all.filter((m) => m.seen > 0).length;
        const state: OperationState = hit === 0 ? "not-exercised" : hit === all.length ? "full" : "partial";
        if (hit > 0) operationsCovered += 1;
        return { id: operation.id, action: operation.action, state, messages, ...(reply ? { reply } : {}) };
      });
    return { id: channel.id, address: channel.address, protocols: channel.protocols, tags: channel.tags, used: false, operations };
  });
  // A channel is used when any operation on it, or any reply that travels on it, saw a message.
  const usedChannels = new Set<string>();
  for (const channel of channels) {
    for (const operation of channel.operations) {
      if (operation.messages.some((m) => m.seen > 0)) usedChannels.add(channel.id);
      if (operation.reply?.messages.some((m) => m.seen > 0)) usedChannels.add(operation.reply.channelId);
    }
  }
  for (const f of findings.values()) {
    const sample = f.make({ records: 0, scenarios: [], steps: [] });
    if (sample.kind === "undeclared-direction" || sample.kind === "invalid-payload") usedChannels.add(sample.channelId);
  }
  const finished = channels.map((channel) => ({ ...channel, used: usedChannels.has(channel.id) }));

  const notChecked = [...seen.values()].reduce((sum, entry) => sum + (entry.tally.records - entry.checked), 0);
  return {
    version: 1,
    kind: "asyncapi",
    spec: { name, hash: model.hash, declaredVersion: model.declaredVersion, title: model.title, version: model.version },
    perspective,
    inputs: { records: counted, scenarios: scenarios.size, sent, received: counted - sent },
    measures: {
      channels: measure(usedChannels.size, model.channels.length),
      operations: measure(operationsCovered, model.operations.length),
      messages: measure(pairsCovered, pairsTotal),
      payloads: { checked: payloadsChecked, valid: payloadsValid, notChecked },
    },
    channels: finished,
    findings: [...findings.values()].map((f) => {
      const made = f.make(f.tally.refs());
      return made.kind === "invalid-payload" && f.issues ? { ...made, issues: [...f.issues.values()] } : made;
    }),
    skipped: { otherSpecs, withoutSpec },
  };
}
