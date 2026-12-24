/**
 * Where spans are exported to, from the config and the variables OpenTelemetry's SDKs read, so a suite set up for
 * those needs no endpoint of its own.
 */
import type { ExportTarget } from "./queue";

const DEFAULT_ENDPOINT = "http://localhost:4318";
const PATH = "/v1/traces";

type Environment = Readonly<Record<string, string | undefined>>;

const value = (env: Environment, name: string): string | undefined => env[name]?.trim() || undefined;

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** `key=value,key2=value2`, percent-encoded, as `OTEL_EXPORTER_OTLP_HEADERS` is written. */
const headersOf = (text: string | undefined): Record<string, string> => {
  const headers: Record<string, string> = {};
  for (const entry of text?.split(",") ?? []) {
    const at = entry.indexOf("=");
    const name = at < 0 ? "" : entry.slice(0, at).trim();
    if (name !== "") {
      headers[name.toLowerCase()] = decoded(entry.slice(at + 1).trim());
    }
  }
  return headers;
};

export const exportTarget = (
  config: { readonly endpoint?: string | undefined; readonly headers?: Readonly<Record<string, string>> | undefined },
  env: Environment
): ExportTarget => {
  const base = value(env, "OTEL_EXPORTER_OTLP_ENDPOINT") ?? DEFAULT_ENDPOINT;
  const endpoint =
    config.endpoint ??
    value(env, "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT") ??
    `${base.endsWith("/") ? base.slice(0, -1) : base}${PATH}`;
  const named = headersOf(value(env, "OTEL_EXPORTER_OTLP_TRACES_HEADERS") ?? value(env, "OTEL_EXPORTER_OTLP_HEADERS"));
  const configured = Object.fromEntries(Object.entries(config.headers ?? {}).map(([name, header]) => [name.toLowerCase(), header]));
  return { endpoint, headers: { ...named, ...configured } };
};
