---
"@autometa/assertions": patch
"@autometa/http": patch
"@autometa/messages": patch
---

The records of the HTTP steps say what they checked. A status, header or body record has the matcher `status`,
`header` or `body` and names its response ("status of the order"), and a header or body record now holds the
expected and received values, with the client's mask rules and declared secrets applied. A record is marked
`masked` when a mask rule or a declared secret hid something in it, and `withheld` only when it holds no value,
as for the assertions of a mapping's `check` escape.
