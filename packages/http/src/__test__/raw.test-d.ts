import { HTTP } from "../http";

// Type-level tests: checked by `pnpm --filter @autometa/http type-check` (nothing here runs).

declare const http: HTTP;

export function accepts() {
  void http.raw("{").post();
  void http.raw(new Uint8Array(2)).post();
  void http.raw(Buffer.from("x")).post();
  void http.raw(new ArrayBuffer(2)).post();
}

export function refuses() {
  // @ts-expect-error an object is sent with .data(...), as JSON
  http.raw({ a: 1 });
  // @ts-expect-error a number is not bytes
  http.raw(1);
  // @ts-expect-error nothing is not a body
  http.raw();
}
