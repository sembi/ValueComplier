import type { Clock } from "../platform/clock";

export interface ActivityEntry {
  sequence: number;
  entityType: "customer" | "billing_period" | "document" | "page" | "processing_attempt";
  entityId: string;
  from: string | null;
  to: string;
  /** Who caused the change, e.g. "customer", "worker", "system:period-rollover". */
  actor: string;
  at: string;
}

export class ActivityLog {
  private readonly entries: ActivityEntry[] = [];

  constructor(private readonly clock: Clock) {}

  record(entityType: ActivityEntry["entityType"], entityId: string, from: string | null, to: string, actor: string): void {
    this.entries.push({ sequence: this.entries.length + 1, entityType, entityId, from, to, actor, at: this.clock.now() });
  }

  list(): readonly ActivityEntry[] {
    return this.entries;
  }
}
