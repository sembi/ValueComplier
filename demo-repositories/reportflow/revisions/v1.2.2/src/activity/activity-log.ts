import type { Clock } from "../platform/clock";

export interface ActivityEntry {
  sequence: number;
  entityType: "customer" | "report_request" | "report_execution";
  entityId: string;
  from: string | null;
  to: string;
  at: string;
}

export class ActivityLog {
  private readonly entries: ActivityEntry[] = [];

  constructor(private readonly clock: Clock) {}

  record(entityType: ActivityEntry["entityType"], entityId: string, from: string | null, to: string): void {
    this.entries.push({ sequence: this.entries.length + 1, entityType, entityId, from, to, at: this.clock.now() });
  }

  list(): readonly ActivityEntry[] {
    return this.entries;
  }
}
