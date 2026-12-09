import { HTTP, type PathNames } from "../http";
import type { HTTPResponse } from "../http-response";

// Type-level tests: checked by `pnpm --filter @autometa/http type-check` (nothing here runs).

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

declare const http: HTTP;
declare const jobId: string;

// 1. PathNames reads {placeholders}, the way OpenAPI writes them.
export type _n1 = Assert<Equal<PathNames<"v1/admin/cities/contract-repairs/{jobId}">, "jobId">>;
export type _n2 = Assert<Equal<PathNames<"v1/orgs/{orgId}/jobs/{jobId}">, "orgId" | "jobId">>;
export type _n3 = Assert<Equal<PathNames<"v1/jobs/{jobId}:cancel">, "jobId">>;
export type _n4 = Assert<Equal<PathNames<"v1/health">, never>>;
export type _n5 = Assert<Equal<PathNames<string>, never>>;
export type _n6 = Assert<Equal<PathNames<"http://localhost:3005/v1/jobs/:jobId">, never>>;

// 2. The verbs need every placeholder filled (D-29 item 3).
export function filled() {
  void http.route("v1", "jobs", "{jobId}").path({ jobId }).get();
  void http.route("v1/jobs/{jobId}").path({ jobId: 7 }).get();
  void http.route("v1/health").get();
  void http.route("v1/orgs/{orgId}/jobs/{jobId}").path({ orgId: "o", jobId }).get();
  void http.route("v1", "orgs", "{orgId}").route("jobs/{jobId}").path({ orgId: "o", jobId }).get();
}

export function early() {
  // @ts-expect-error call .path({ ... }) first: the route has {placeholders} with no value yet
  void http.route("v1/jobs/{jobId}").get();
  // @ts-expect-error the same for every verb
  void http.route("v1/jobs/{jobId}").post();
  // @ts-expect-error and for poll
  void http.route("v1/jobs/{jobId}").poll({ until: () => true, attempts: 1 });
  // @ts-expect-error a route added after .path brings its own placeholders
  void http.route("orgs/{orgId}").path({ orgId: 1 }).route("jobs/{jobId}").get();
}

// 3. .path is checked against the template.
export function checked() {
  const getJob = http.route("v1/jobs/{jobId}");
  // @ts-expect-error a misspelt key: jobID is not a placeholder of this route
  getJob.path({ jobID: jobId });
  // @ts-expect-error a key the route has no placeholder for
  getJob.path({ jobId, extra: 1 });
  // @ts-expect-error a missing key in a two-placeholder route
  http.route("v1/orgs/{orgId}/jobs/{jobId}").path({ jobId });
  // @ts-expect-error a value must be a string or a number
  getJob.path({ jobId: true });
}

// 4. A prefix is a value: the missing placeholders travel with it, and with .returns(...).
export function prefix() {
  const getJob = http.route("v1/jobs/{jobId}").returns<{ status: string }>();
  void getJob.path({ jobId }).get();
  // @ts-expect-error still missing on the stored prefix
  void getJob.get();
}

// 5. A route built at run time is not checked by the compiler (the request refuses to send it, AM4101).
export function dynamic(segments: string[], path: string) {
  void http.route(...segments).get();
  void http.route(path).get();
  void http.route(path).path({ anything: 1 });
}

// 6. A client with a placeholder left is not a plain HTTP, so a helper that takes one is not handed a half-built request.
function sendIt(client: HTTP) {
  return client.get();
}
export function helperArgs() {
  void sendIt(http.route("health"));
  // @ts-expect-error this client has a {placeholder} to fill first
  void sendIt(http.route("jobs/{jobId}"));
  void sendIt(http.route("jobs/{jobId}").path({ jobId }));
}

// 7. The response type survives .path.
export async function response() {
  const res = await http.route("jobs/{jobId}").returns<{ ok: boolean }>().path({ jobId }).get();
  type _r = Assert<Equal<typeof res, HTTPResponse<{ ok: boolean }>>>;
}
