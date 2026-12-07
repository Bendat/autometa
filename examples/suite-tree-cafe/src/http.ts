/**
 * A stand-in for the HTTP client the cafe's services are called with. It answers from memory and keeps the address it
 * was asked for, so a step can see which base URL a client was built with.
 */
export interface Http {
  readonly base: string;
  /** A client for the same service under a path prefix. */
  with(prefix: string): Http;
  get(path: string): { readonly status: 200; readonly body: { readonly url: string } };
}

export const makeHttp = (base: string): Http => ({
  base,
  with: (prefix) => makeHttp(`${base}${prefix}`),
  get: (path) => ({ status: 200, body: { url: `${base}${path}` } }),
});

/** The client of the bills service, built from the HTTP client of the module that owns it. */
export class BillsClient {
  constructor(private readonly http: Http) {}
  totalUrl(): string {
    return this.http.get("/total").body.url;
  }
}
