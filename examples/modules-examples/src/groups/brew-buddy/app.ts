import type { AuditLog } from "../../audit-log";
import type { BrewBuddyService } from "./services/brew-buddy-service";

export class BrewBuddyApp {
  readonly id = "brew-buddy-app";

  constructor(
    public readonly service: BrewBuddyService,
    public readonly audit: AuditLog
  ) {}
}
