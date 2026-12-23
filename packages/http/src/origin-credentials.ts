import type { HTTPRequest } from "./http-request";
import { BUILT_IN_QUERY_NAMES, CREDENTIAL_HEADER_NAMES, maskingFor } from "./masking";
import type { HTTPAdditionalOptions } from "./types";

/*
 * A client's credentials belong to its base URL (D-194): a request to another origin (scheme, host, port) is sent without
 * them unless the call says `keepCredentials: true`. A credential is what the redirect rule takes it to be: a credential
 * header, a signed-URL or token query parameter, and any header or parameter the request masks by name.
 */

/** The origin of an http(s) URL, read as `fetch` reads it; `undefined` for anything else (a relative base URL). */
export function originOf(url: string | undefined): string | undefined {
  if (url === undefined) {
    return undefined;
  }
  try {
    const { protocol, origin } = new URL(url);
    return protocol === "http:" || protocol === "https:" ? origin : undefined;
  } catch {
    return undefined;
  }
}

/** The origin each value the client set belongs to. `home` is the client's first base URL, where what a plugin adds belongs. */
export interface CredentialOwners {
  readonly home: string | undefined;
  /** Where the `headers` of the client's transport options belong. */
  readonly optionHeaders: string | undefined;
  header(name: string): string | undefined;
  param(name: string): string | undefined;
  /** What of the parameter's value was added for the origin it belongs to. */
  ownParam(name: string): unknown;
}

type Values = Record<string, unknown>;

const isPlainObject = (value: unknown): value is Values => {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
};

/** A value with its lists and plain objects copied all the way down, so that a write in place stays in the copy. */
export function copyValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(copyValue) as T;
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, copyValue(item)])) as T;
  }
  return value;
}

/** Whether two values read the same, lists and plain objects compared by what they hold. */
function sameValue(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => sameValue(item, right[index]));
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const names = Object.keys(left);
    return names.length === Object.keys(right).length && names.every((name) => name in right && sameValue(left[name], right[name]));
  }
  return Object.is(left, right);
}

/** The request as the client wrote it, taken before any plugin or hook has seen it. */
export interface WrittenRequest {
  readonly headers: Readonly<Values>;
  readonly params: Readonly<Values>;
  readonly optionHeaders: Readonly<Values>;
}

/**
 * The copies are deep, so that a hook that rewrites a list or an object in place is seen to have. Also gives the request a
 * copy of the transport options' `headers`: the object may be the client's own, and a plugin that writes to it, or what
 * is withheld from this request, must not change it.
 */
export function writtenBy(request: HTTPRequest<unknown>, options: HTTPAdditionalOptions<unknown>): WrittenRequest {
  const headers = options["headers"] as Values | undefined;
  if (headers) {
    (options as Values)["headers"] = copyValue({ ...headers });
  }
  return {
    headers: copyValue(request.headers),
    params: copyValue(request.params as Values),
    optionHeaders: copyValue({ ...headers }),
  };
}

const queryNames = new Set(BUILT_IN_QUERY_NAMES.map((name) => name.toLowerCase()));

/**
 * Takes off a request everything that is a credential of another origin than the one it goes to. A value the client wrote
 * belongs where the client's base URL was when it was set; a value a plugin or a hook added or changed belongs to the
 * client's first base URL, and what the client had written for this origin is put back.
 */
export function withholdCredentials(
  request: HTTPRequest<unknown>,
  options: HTTPAdditionalOptions<unknown>,
  client: { readonly written: WrittenRequest; readonly owners: CredentialOwners; readonly callHeaders: unknown }
): void {
  // The base URL as it is now, so a plugin that sends the request elsewhere is judged by where it sends it.
  const target = originOf(request.baseUrl);
  if (target === undefined) {
    return;
  }
  const { written, owners } = client;
  const masking = maskingFor(request);
  const credentialHeader = (name: string): boolean =>
    CREDENTIAL_HEADER_NAMES.includes(name.toLowerCase()) || masking.header(name) === "masked";
  const credentialParam = (name: string): boolean => queryNames.has(name.toLowerCase()) || masking.query(name) === "masked";
  const elsewhere = (owner: string | undefined): boolean => owner !== undefined && owner !== target;

  const filter = (
    values: Values,
    before: Readonly<Values>,
    credential: (name: string) => boolean,
    owner: (name: string) => string | undefined,
    ownPart: (name: string) => unknown = (name) => before[name]
  ) => {
    for (const name of Object.keys(values).filter(credential)) {
      const own = before[name];
      const unchanged = own !== undefined && sameValue(own, values[name]);
      const fromHere = own !== undefined && !elsewhere(owner(name));
      if (fromHere && (unchanged || elsewhere(owners.home))) {
        values[name] = copyValue(ownPart(name) ?? own);
      } else if (unchanged || elsewhere(owners.home)) {
        delete values[name];
      }
    }
  };
  filter(request.headers, written.headers, credentialHeader, (name) => owners.header(name));
  filter(
    request.params as Values,
    written.params,
    credentialParam,
    (name) => owners.param(name),
    (name) => owners.ownParam(name)
  );

  // Transport options carry headers too. What this call passed is for this request, wherever it goes; the rest was set
  // with the client's options. A `null` removes a header and carries nothing.
  const headers = options["headers"] as Values | null | undefined;
  if (headers) {
    const ofCall = client.callHeaders !== undefined;
    filter(
      headers,
      written.optionHeaders,
      (name) => headers[name] !== null && headers[name] !== undefined && credentialHeader(name),
      () => (ofCall ? target : owners.optionHeaders)
    );
  }
}
