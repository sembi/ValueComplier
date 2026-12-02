import type { EventBus } from "../events/event-bus";
import type { SupportStore } from "../store/in-memory-store";
import type { UsageLedger } from "./usage-ledger";

/**
 * Records AI resolution usage from conversation closures.
 * Closure notifications can be delivered more than once; the ledger key makes recording idempotent.
 */
export function registerUsageMetering(bus: EventBus, store: SupportStore, ledger: UsageLedger): void {
  bus.subscribe("notification.delivered", ({ notification, delivery }) => {
    if (notification.type !== "conversation.closed") return;

    const conversation = store.getConversation(notification.conversationId);
    const aiAnswered = store.aiResponsesFor(conversation.id).some((r) => r.outcome === "answered");
    if (!aiAnswered) return;

    ledger.record({
      usageKey: `closure:${notification.closureId}`,
      quantity: 1,
      customerId: notification.customerId,
      issueId: notification.issueId,
      conversationId: conversation.id,
      sourceType: "conversation_closure",
      sourceId: notification.closureId,
      trigger: { type: "notification", id: notification.notificationId, deliveryId: delivery.deliveryId },
      description: `Conversation ${conversation.id} closed (${notification.reason})`,
    });
  });
}
