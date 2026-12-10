/**
 * The audit log that the root's `audit` fixture builds once per scenario. Steps on any node read it through `app`.
 */
export class AuditLog {
  readonly entries: string[] = [];

  record(...entries: string[]): void {
    this.entries.push(...entries);
  }
}
