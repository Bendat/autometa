---
"@autometa/http": minor
---

`ensure.http.last({ operationId })` and `lastHttpResponse({ operationId })` can answer a typed reply. Declare
the operations in the new `HttpOperationReplies` interface, by status, with the types
`autometa generate openapi` writes:

```ts
declare module "@autometa/autometa" {
  interface HttpOperationReplies {
    getOrder: { 200: GetOrderResponse200; 404: GetOrderResponse404 };
  }
}
```
