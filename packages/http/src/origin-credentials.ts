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
  header(name: string): string | undefined;
  param(name: string): string | undefined;
}

type Values = Record<string, unknown>;

/** The request as the client wrote it, taken before any plugin or hook has seen it. */
export interface WrittenRequest {
  readonly headers: Readonly<Values>;
  readonly params: Readonly<Values>;
}

export const writtenBy = (request: HTTPRequest<unknown>): WrittenRequest => ({
  headers: { ...request.headers },
  params: { ...request.params },
});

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

  const filter = (values: Values, before: Readonly<Values>, credential: (name: string) => boolean, owner: (name: string) => string | undefined) => {
    for (const name of Object.keys(values).filter(credential)) {
      const own = before[name];
      if (!elsewhere(own !== undefined && own === values[name] ? owner(name) : owners.home)) {
        continue;
      }
      if (own !== undefined && !elsewhere(owner(name))) {
        values[name] = own;
      } else {
        delete values[name];
      }
    }
  };
  filter(request.headers, written.headers, credentialHeader, (name) => owners.header(name));
  filter(request.params as Values, written.params, credentialParam, (name) => owners.param(name));

  // Transport options carry headers too. What this call passed is for this call; the rest is the client's. The object is
  // copied: it may be the client's own.
  const headers = options["headers"] as Values | undefined;
  if (headers !== undefined && elsewhere(owners.home)) {
    const own = (client.callHeaders ?? {}) as Values;
    (options as Values)["headers"] = Object.fromEntries(
      Object.entries(headers).filter(
        ([name, value]) => value === null || value === undefined || own[name] === value || !credentialHeader(name)
      )
    );
  }
}
