import { HTTP } from "../http";
import type { HTTPResponse } from "../http-response";

// Type-level tests: checked by `pnpm --filter @autometa/http type-check` (nothing here runs).

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

declare function schema<Out>(): {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: "test";
    readonly validate: (value: unknown) => { readonly value: Out } | { readonly issues: readonly { readonly message: string }[] };
  };
};

declare const http: HTTP;
declare const CreateJob: ReturnType<typeof schema<{ jobId: string }>>;
declare const ErrorBody: ReturnType<typeof schema<{ title: string }>>;

// 1. A status narrows the response, and the body with it (HC2): the precondition and the typed value in one step.
export async function code() {
  const res = await http.route("v1", "jobs").returns({ 202: CreateJob, "4xx": ErrorBody }).post();
  const job = res.expect(202).data;
  type _job = Assert<Equal<typeof job, { jobId: string }>>;
  const created = res.expect(202);
  type _status = Assert<Equal<typeof created.status, 202>>;
}

// 2. A class keeps the members whose statuses are in it, and those of the class that are specific keep their own bodies.
export async function statusClass() {
  const res = await http.returns({ 200: CreateJob, 404: ErrorBody, "4xx": ErrorBody }).get();
  const failed = res.expect("4xx");
  if (failed.status === 404) {
    const _title: string = failed.data.title;
  }
  // @ts-expect-error 200 is not a 4xx
  failed.status === 200;
  const ok = res.expect("2xx");
  // @ts-expect-error a 2xx with a schema (200) is the only status left, so 404 is no longer possible
  ok.status === 404;
}

// 3. A list narrows to every status in it.
export async function list() {
  const res = await http.returns({ 200: CreateJob, 404: ErrorBody }).get();
  const either = res.expect([200, 404]);
  if (either.status === 200) {
    const _jobId: string = either.data.jobId;
  } else {
    const _title: string = either.data.title;
  }
}

// 4. A name or a comparison is checked when it runs, so it does not narrow.
export async function nameAndComparison() {
  const res = await http.returns({ 200: CreateJob }).get();
  const byName = res.expect("Created");
  type _name = Assert<Equal<typeof byName, typeof res>>;
  const byComparison = res.expect("<500");
  type _comparison = Assert<Equal<typeof byComparison, typeof res>>;
  const mixed = res.expect([200, "Created"]);
  type _mixed = Assert<Equal<typeof mixed, typeof res>>;
}

// 5. On an untyped response it narrows the status, and the body stays unknown.
export async function untyped() {
  const res = await http.route("v1", "jobs").get();
  const ok = res.expect(200);
  type _ok = Assert<Equal<typeof ok, HTTPResponse<unknown, 200>>>;
  // @ts-expect-error still unknown
  ok.data.jobId;
}

// 6. A number that is not a status is a compile error.
export async function notAStatus() {
  const res = await http.get();
  // @ts-expect-error 99 is not an HTTP status
  res.expect(99);
}
