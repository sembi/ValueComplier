import type { EventBus } from "../events/event-bus";
import type { SupportStore } from "../store/in-memory-store";
import type { UsageLedger } from "./usage-ledger";

/**
 * Records AI resolution usage when the end customer confirms their problem is solved.
 */
export function registerUsageMetering(bus: EventBus, store: SupportStore, ledger: UsageLedger): void {
  bus.subscribe("resolution.confirmed", ({ issue, conversation, confirmation }) => {
    ledger.record({
      usageKey: `issue:${issue.id}`,
      quantity: 1,
      customerId: issue.customerId,
      issueId: issue.id,
      conversationId: conversation.id,
      sourceType: "issue",
      sourceId: issue.id,
      trigger: { type: "customer_confirmation", id: confirmation.id },
      description: `Issue ${issue.id} confirmed solved by the customer`,
    });
  });
}
