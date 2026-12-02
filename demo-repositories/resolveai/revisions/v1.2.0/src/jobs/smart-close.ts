import { system } from "../domain/actor";
import { SMART_CLOSE_INACTIVITY_HOURS } from "../config";
import { hoursBetween, type Clock } from "../platform/clock";
import type { ClosureService } from "../services/closure-service";
import type { SupportStore } from "../store/in-memory-store";
import type { ScheduledJob } from "./scheduler";

/**
 * Smart Close keeps queues tidy: conversations where the assistant has replied and the
 * customer has gone quiet are closed after SMART_CLOSE_INACTIVITY_HOURS.
 */
export function smartCloseJob(store: SupportStore, closures: ClosureService, clock: Clock): ScheduledJob {
  return {
    name: "smart-close",
    run() {
      const now = clock.now();
      let closed = 0;
      for (const conversation of store.conversations.values()) {
        if (conversation.status !== "awaiting_customer" || conversation.handler !== "ai") continue;
        if (hoursBetween(conversation.lastActivityAt, now) < SMART_CLOSE_INACTIVITY_HOURS) continue;
        closures.close(conversation, { reason: "inactivity", closedBy: system("smart-close") });
        closed++;
      }
      return closed;
    },
  };
}
