/**
 * What may leave the process in a span: the run's mask rules (declared secrets and `reporting.redact` values, secret
 * shapes, URL credentials, and query parameters that carry a credential or that `reporting.mask` names), then a cap.
 */
import { redact, registeredMaskNames } from "@autometa/env";
import { BUILT_IN_QUERY_NAMES, SECRET_SHAPE } from "@autometa/errors/internal";

/** The most characters a span's name, or an attribute of it, carries. */
export const NAME_LIMIT = 200;

/** The most characters a failed span's message carries. */
export const MESSAGE_LIMIT = 500;

const MASK = "‹masked›";

const SECRET_SHAPES = new RegExp(SECRET_SHAPE.source, "g");

/** The `user:pass@` of a URL. The scheme is bounded, so a long run of letters is not scanned again from each of them. */
const USERINFO = /([a-z][a-z0-9+.-]{0,31}:\/\/)[^/?#\s]*@/gi;

const QUERY_PARAMETER = /([?&])([^=&#?\s"']+)=([^&#\s"']*)/g;

const decoded = (name: string): string => {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

const maskQuery = (text: string): string => {
  const names = new Set([...BUILT_IN_QUERY_NAMES, ...registeredMaskNames().query].map((name) => name.toLowerCase()));
  return text.replace(QUERY_PARAMETER, (all, separator: string, name: string) =>
    names.has(decoded(name).toLowerCase()) ? `${separator}${name}=${MASK}` : all
  );
};

/** `text` as it may be exported: masked, and cut to `limit` characters. */
export const maskText = (text: string, limit: number = NAME_LIMIT): string => {
  const masked = maskQuery(redact(text).replace(USERINFO, "$1")).replace(SECRET_SHAPES, MASK);
  return masked.length > limit ? `${masked.slice(0, limit - 1)}…` : masked;
};
