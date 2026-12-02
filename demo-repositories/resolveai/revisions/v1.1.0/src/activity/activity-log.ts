import { describeActor, type Actor } from "../domain/actor";
import type { Clock } from "../platform/clock";

export interface ActivityEntry {
  sequence: number;
  entityType: "customer" | "issue" | "conversation" | "proposed_action";
  entityId: string;
  from: string | null;
  to: string;
  actor: string;
  at: string;
}

export class ActivityLog {
  private readonly entries: ActivityEntry[] = [];

  constructor(private readonly clock: Clock) {}

  record(entityType: ActivityEntry["entityType"], entityId: string, from: string | null, to: string, actor: Actor): void {
    this.entries.push({
      sequence: this.entries.length + 1,
      entityType,
      entityId,
      from,
      to,
      actor: describeActor(actor),
      at: this.clock.now(),
    });
  }

  list(): readonly ActivityEntry[] {
    return this.entries;
  }
}
