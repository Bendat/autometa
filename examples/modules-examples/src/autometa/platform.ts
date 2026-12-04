import { App } from "@autometa/runner";

/**
 * A service owned by the shared ("platform") composition root. Every group
 * environment can depend on it without registering it again.
 */
export class AuditLog {
  readonly entries: string[] = [];

  record(...entries: string[]): void {
    this.entries.push(...entries);
  }
}

export class PlatformApp {
  readonly id: string = "platform-app";

  constructor(public readonly audit: AuditLog) {}
}

/**
 * The base runner's app. Groups that do not call `.extendApp(...)` get this app;
 * groups that do compose their own app on the same container (see
 * `src/groups/brew-buddy/autometa.steps.ts`).
 */
export const platformCompositionRoot = App.compositionRoot(PlatformApp, {
  deps: [AuditLog],
  setup: (compose) => {
    compose.registerClass(AuditLog);
  },
});
