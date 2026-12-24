/**
 * NOT PUBLIC API. `@autometa/http/internal` exists only so Autometa's own runtimes (`autometa perf`) can install the
 * default transport (D-213) and the request guard (PF35) that every client in the process uses. Shared by cli and http;
 * not for projects. Nothing exported here carries a semver promise: it may change or disappear in any release, including
 * a patch. Do not import it from your own code; perf installs a faster transport and its target check itself.
 */
export { installDefaultTransport, installedTransport } from "./default-transport";
export type { TransportFactory } from "./default-transport";
export { guardRequest, installRequestGuard } from "./request-guard";
export type { GuardedRequest, RequestGuard } from "./request-guard";
