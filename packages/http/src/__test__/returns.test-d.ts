import { HTTP } from "../http";
import type { HTTPResponse } from "../http-response";

// Type-level tests: checked by `pnpm --filter @autometa/http type-check` (nothing here runs).

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

/** A Standard Schema whose output is `Out`, the way zod, valibot and arktype describe theirs. */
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

// 1. Without .returns, a response is HTTPResponse<unknown> (D-29 item 1).
export async function untyped() {
  const res = await http.route("v1", "jobs").get();
  type _unknown = Assert<Equal<typeof res, HTTPResponse<unknown>>>;
  // @ts-expect-error data is unknown until narrowed
  res.data.jobId;
}

// 2. .returns({...}) discriminates by status (HC2).
export async function discriminated() {
  const res = await http.route("v1", "jobs").returns({ 202: CreateJob, "4xx": ErrorBody }).post();
  if (res.status === 202) {
    const _jobId: string = res.data.jobId;
    type _s = Assert<Equal<typeof res.status, 202>>;
  } else if (res.status === 404) {
    // a class schema covers 404, and its body may be empty (D-29 item 2)
    const _title: string | undefined = res.data?.title;
    // @ts-expect-error the body may be empty under a class schema
    res.data.title;
  } else if (res.status === 500) {
    // a status with no schema is unknown
    const _body: unknown = res.data;
    // @ts-expect-error unknown until narrowed
    res.data.title;
  }
}

// 3. A status-specific schema wins over its class, and its body is not optional.
export async function specificWins() {
  const res = await http.returns({ 404: ErrorBody, "4xx": CreateJob }).get();
  if (res.status === 404) {
    const _title: string = res.data.title;
  }
}

// 4. A response with a schema for every status in a class leaves no catch-all member for it.
export async function allStatuses() {
  const res = await http.returns({ 200: CreateJob }).get();
  if (res.status === 200) {
    const _jobId: string = res.data.jobId;
  }
  // @ts-expect-error 200 is the only status with a typed body
  const _wrong: string = res.status === 201 ? res.data.jobId : "";
}

// 5. The one documented cast is .returns<T>() (D-29 item 1).
export async function cast() {
  const res = await http.route("v1", "jobs").returns<{ jobId: string }>().get();
  type _cast = Assert<Equal<typeof res, HTTPResponse<{ jobId: string }>>>;
  const _jobId: string = res.data.jobId;
}

// 6. The verb generic still compiles (deprecated): it returns HTTPResponse<T>.
export async function verbGeneric() {
  const res = await http.route("v1", "jobs").get<{ jobId: string }>();
  type _verb = Assert<Equal<typeof res, HTTPResponse<{ jobId: string }>>>;
  const posted = await http.post<{ ok: boolean }>();
  const _ok: boolean = posted.data.ok;
}

// 7. A later .returns(...) replaces the first: the type is the set the last call describes.
export async function replaces() {
  const request = http.returns({ 200: CreateJob }).returns({ 404: ErrorBody });
  const res = await request.get();
  if (res.status === 404) {
    const _title: string = res.data.title;
  }
  if (res.status === 200) {
    // @ts-expect-error 200 is described by the first call only, so it is unknown now
    const _jobId: string = res.data.jobId;
  }
}

// 8. Typed requests stay assignable to the plain client type, so helpers keep their signatures.
function helper(client: HTTP) {
  return client.route("health").get();
}
void helper(http.returns({ 200: CreateJob }));
void helper(http.returns<{ ok: true }>());

// 9. Existing HTTPResponse<Body> annotations keep compiling.
declare const annotated: HTTPResponse<{ jobId: string }>;
const _plain: HTTPResponse<{ jobId: string }, number> = annotated;

// 9b. A status-class schema types its status as the schema output or undefined, and nothing else: an empty body is
// undefined at run time too (schema.map.ts), so `res.data.title` must not type-check after a `!== undefined` check.
export async function classBodyIsOptional() {
  const res = await http.returns({ "4xx": ErrorBody }).get();
  if (res.status === 401) {
    type _body = Assert<Equal<typeof res.data, { title: string } | undefined>>;
    if (res.data !== undefined) {
      const _title: string = res.data.title;
    }
    // @ts-expect-error the body may be undefined, so it is not safe to read without a check
    res.data.title;
  }
}

// 10. A status that is not a status is a compile error.
// @ts-expect-error 99 is not an HTTP status
http.returns({ 99: CreateJob });
// @ts-expect-error neither is "6xx"
http.returns({ "6xx": CreateJob });

// 7. A quoted status key is a status, the same as the number: "200" is 200 (the runtime reads both).
export async function quotedStatus() {
  const res = await http.returns({ "200": CreateJob }).get();
  if (res.status === 200) {
    const _jobId: string = res.data.jobId;
    type _s = Assert<Equal<typeof res.status, 200>>;
  }
  // @ts-expect-error 200 is the only status with a typed body
  const _wrong: string = res.status === 201 ? res.data.jobId : "";
}

export async function quotedStatusWithItsClass() {
  const res = await http.returns({ "200": CreateJob, "2xx": ErrorBody }).get();
  if (res.status === 200) {
    // a 200 is Job: the class schema is for the other 2xx
    const _jobId: string = res.data.jobId;
    // @ts-expect-error not the class schema's body
    res.data.title;
  } else if (res.status === 204) {
    const _title: string | undefined = res.data?.title;
  }
}

export async function quotedAndNumericMixed() {
  const res = await http.returns({ 200: CreateJob, "404": ErrorBody }).get();
  if (res.status === 200) {
    const _jobId: string = res.data.jobId;
  } else if (res.status === 404) {
    const _title: string = res.data.title;
  }
  const _ok: typeof res = res;
}

export async function quotedKeyIsNarrowedByExpect() {
  const res = (await http.returns({ "200": CreateJob, "4xx": ErrorBody }).get()).expect(200);
  const _jobId: string = res.data.jobId;
}

export function quotedKeyIsStillAKeyOfSomethingReal() {
  // @ts-expect-error "20" is not a status
  http.returns({ "20": CreateJob });
  // @ts-expect-error "ok" is neither a status nor a class
  http.returns({ ok: CreateJob });
}

// .schema(...) after .returns(...) does not type the response: it resolves with HTTPResponse<unknown> (D-26). The
// schema still validates at run time, so the type must not promise what the previous .returns said.
export async function schemaAfterReturnsIsUnknown() {
  const res = await http.returns({ 200: CreateJob }).schema(() => ({ id: 1 }), 200).get();
  type _unknown = Assert<Equal<typeof res, HTTPResponse<unknown>>>;
  // @ts-expect-error data is unknown: the .returns type is gone
  res.data.jobId;
}

export async function schemaRangeAfterReturnsIsUnknown() {
  const res = await http
    .returns({ 200: CreateJob })
    .schema(() => ({ id: 1 }), { from: 200, to: 299 })
    .get();
  type _unknown = Assert<Equal<typeof res, HTTPResponse<unknown>>>;
}

export async function sharedSchemaAfterReturnsIsUnknown() {
  const res = await http.returns({ 200: CreateJob }).sharedSchema(() => ({ id: 1 }), 200).get();
  type _unknown = Assert<Equal<typeof res, HTTPResponse<unknown>>>;
  // @ts-expect-error data is unknown: the .returns type is gone
  res.data.jobId;
}

// QUERY takes the same typing as the other verbs (D-156).
export async function queryVerb() {
  const plain = await http.route("v1", "jobs", "search").data({ status: "open" }).query();
  type _unknown = Assert<Equal<typeof plain, HTTPResponse<unknown>>>;

  const res = await http.route("v1", "jobs", "search").returns({ 202: CreateJob, "4xx": ErrorBody }).query();
  if (res.status === 202) {
    const _jobId: string = res.data.jobId;
    type _s = Assert<Equal<typeof res.status, 202>>;
  }
}
