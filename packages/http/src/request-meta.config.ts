import type { BodyKind } from "./content-type";
import { SchemaMap } from "./schema.map";
import type {
  HTTPAdditionalOptions,
  HTTPRetryOptions,
  RequestHook,
  ResponseHook,
  SchemaParser,
  StatusCode,
} from "./types";

export interface SchemaConfig {
  schemas: SchemaMap;
  requireSchema: boolean;
  /** How to read a response body, whatever its content type says. Absent: by the `Content-Type` (D-163). */
  parseAs?: BodyKind;
}

export interface HTTPHooks {
  onSend: [string, RequestHook][];
  onReceive: [string, ResponseHook<unknown>][];
}

export class MetaConfig implements SchemaConfig, HTTPHooks {
  schemas: SchemaMap = new SchemaMap();
  requireSchema = false;
  parseAs?: BodyKind;
  onSend: [string, RequestHook][] = [];
  onReceive: [string, ResponseHook<unknown>][] = [];
  throwOnServerError = false;
  options: HTTPAdditionalOptions<unknown> = {};
  retry?: HTTPRetryOptions;
  streamResponse = false;
  timeoutMs: number | undefined = undefined;

  constructor(init?: Partial<MetaConfig>) {
    Object.assign(this, init);
  }
}

export class MetaConfigBuilder {
  private schemaMapValue = new SchemaMap();
  private requireSchemaValue = false;
  private parseAsValue: BodyKind | undefined;
  private onBeforeSendHooks: [string, RequestHook][] = [];
  private onAfterReceiveHooks: [string, ResponseHook<unknown>][] = [];
  private throwOnServerErrorValue = false;
  private optionsValue: HTTPAdditionalOptions<unknown> = {};
  private retryOptionsValue: HTTPRetryOptions | undefined;
  private streamResponseValue = false;
  private timeoutMsValue: number | undefined;

  merge(builder: MetaConfigBuilder) {
    this.schemaMapValue = builder.schemaMapValue.derive();
    this.requireSchemaValue = builder.requireSchemaValue;
    this.parseAsValue = builder.parseAsValue;
    this.onBeforeSendHooks = [...builder.onBeforeSendHooks];
    this.onAfterReceiveHooks = [...builder.onAfterReceiveHooks];
    this.throwOnServerErrorValue = builder.throwOnServerErrorValue;
    this.optionsValue = { ...builder.optionsValue };
    this.retryOptionsValue = builder.retryOptionsValue
      ? { ...builder.retryOptionsValue }
      : undefined;
    this.streamResponseValue = builder.streamResponseValue;
    this.timeoutMsValue = builder.timeoutMsValue;
    return this;
  }

  schemaMap(map: SchemaMap) {
    this.schemaMapValue = map;
    return this;
  }

  schema(parser: SchemaParser, ...codes: StatusCode[]): MetaConfigBuilder;
  schema(
    parser: SchemaParser,
    ...ranges: { from: StatusCode; to: StatusCode }[]
  ): MetaConfigBuilder;
  schema(
    parser: SchemaParser,
    ...args: (StatusCode | { from: StatusCode; to: StatusCode })[]
  ): MetaConfigBuilder {
    args.forEach((arg) => {
      if (typeof arg === "number") {
        this.schemaMapValue.registerStatus(parser, arg);
        return;
      }
      if (Array.isArray(arg)) {
        this.schemaMapValue.registerStatus(parser, ...arg);
        return;
      }
      this.schemaMapValue.registerRange(parser, arg.from, arg.to);
    });
    return this;
  }

  /** Registers `parser` for every status of a class (`4` is `"4xx"`) that has no schema of its own. */
  schemaClass(parser: SchemaParser, digit: 1 | 2 | 3 | 4 | 5) {
    this.schemaMapValue.registerClass(parser, digit);
    return this;
  }

  requireSchema(value: boolean) {
    this.requireSchemaValue = value;
    return this;
  }

  /** Reads response bodies as `kind` whatever their content type says; `null` goes back to reading by the type. */
  parseAs(kind: BodyKind | null) {
    this.parseAsValue = kind ?? undefined;
    return this;
  }

  onBeforeSend(description: string, hook: RequestHook) {
    this.onBeforeSendHooks.push([description, hook]);
    return this;
  }

  onReceiveResponse(description: string, hook: ResponseHook<unknown>) {
    this.onAfterReceiveHooks.push([description, hook]);
    return this;
  }

  throwOnServerError(value: boolean) {
    this.throwOnServerErrorValue = value;
    return this;
  }

  options(options: HTTPAdditionalOptions<unknown>) {
    this.optionsValue = mergeOptions(this.optionsValue, options);
    return this;
  }

  retry(options: HTTPRetryOptions | null) {
    this.retryOptionsValue = options ? { ...options } : undefined;
    return this;
  }

  streamResponse(value: boolean) {
    this.streamResponseValue = value;
    return this;
  }

  timeout(duration: number | null | undefined) {
    if (typeof duration === "number" && duration > 0) {
      this.timeoutMsValue = duration;
    } else {
      this.timeoutMsValue = undefined;
    }
    return this;
  }

  build() {
    const retry = this.retryOptionsValue
      ? { ...this.retryOptionsValue }
      : undefined;

    return new MetaConfig({
      schemas: this.schemaMapValue.derive(),
      requireSchema: this.requireSchemaValue,
      ...(this.parseAsValue ? { parseAs: this.parseAsValue } : {}),
      onSend: [...this.onBeforeSendHooks],
      onReceive: [...this.onAfterReceiveHooks],
      options: { ...this.optionsValue },
      throwOnServerError: this.throwOnServerErrorValue,
      ...(retry ? { retry } : {}),
      streamResponse: this.streamResponseValue,
      timeoutMs: this.timeoutMsValue,
    });
  }

  derive() {
    return new MetaConfigBuilder()
      .schemaMap(this.schemaMapValue.derive())
      .requireSchema(this.requireSchemaValue)
      .parseAs(this.parseAsValue ?? null)
      .throwOnServerError(this.throwOnServerErrorValue)
      .options(this.optionsValue)
      .retry(this.retryOptionsValue ?? null)
      .streamResponse(this.streamResponseValue)
      .timeout(this.timeoutMsValue)
      .setOnBeforeSend(this.onBeforeSendHooks)
      .setOnAfterReceive(this.onAfterReceiveHooks);
  }

  private setOnBeforeSend(hooks: [string, RequestHook][]) {
    this.onBeforeSendHooks = [...hooks];
    return this;
  }

  private setOnAfterReceive(hooks: [string, ResponseHook<unknown>][]) {
    this.onAfterReceiveHooks = [...hooks];
    return this;
  }
}

function mergeOptions(
  target: HTTPAdditionalOptions<unknown>,
  updates: HTTPAdditionalOptions<unknown>
) {
  const next = { ...target } as Record<string, unknown>;
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) {
      delete next[key];
    } else {
      next[key] = value;
    }
  }
  return next as HTTPAdditionalOptions<unknown>;
}
