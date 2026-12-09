import { HTTP } from "../http";
import type { HTTPResponse } from "../http-response";

// Type-level tests: checked by `pnpm --filter @autometa/http type-check` (nothing here runs).
// A streamed body is never read, so it is never validated, so `.returns({ ... })` cannot describe it (AM4109 at run time).

declare function schema<Out>(): {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: "test";
    readonly validate: (value: unknown) => { readonly value: Out } | { readonly issues: readonly { readonly message: string }[] };
  };
};

declare const http: HTTP;
declare const Named: ReturnType<typeof schema<{ name: string }>>;

export async function returnsThenStream() {
  const res = await http.route("v1", "people").returns({ 200: Named }).asStream().get();
  // @ts-expect-error a streamed body is not the schema's output: it is unknown
  res.data.name;
  const _stream: unknown = res.data;
  const _plain: HTTPResponse<unknown> = res;
}

export async function returnsThenStreamResponse() {
  const res = await http.returns({ 200: Named }).streamResponse(true).get();
  // @ts-expect-error unknown
  res.data.name;
}

export function streamThenReturnsIsRefused() {
  // @ts-expect-error a streamed body is not validated: drop .asStream() or .returns(...)
  http.asStream().returns({ 200: Named });
  // @ts-expect-error the same through streamResponse(true)
  http.streamResponse(true).returns({ 200: Named });
}

export async function streamAloneIsUnknown() {
  const res = await http.asStream().get();
  // @ts-expect-error unknown
  res.data.name;
}

export async function theCastStillWorksOnAStream() {
  // .returns<T>() validates nothing, so it can say what a stream is
  const res = await http.asStream().returns<{ name: string }>().get();
  const _name: string = res.data.name;
}

export async function streamingOffKeepsTheTypes() {
  const res = await http.returns({ 200: Named }).streamResponse(false).get();
  if (res.status === 200) {
    const _name: string = res.data.name;
  }
}

export function aStreamingClientIsStillAnHTTP() {
  const client: HTTP = http.returns({ 200: Named }).asStream();
  void client;
}
