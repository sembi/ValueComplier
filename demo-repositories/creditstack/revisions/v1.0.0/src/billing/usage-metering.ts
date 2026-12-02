import type { EventBus } from "../events/event-bus";
import type { ProcessingStore } from "../store/in-memory-store";
import type { UsageLedger } from "./usage-ledger";

/**
 * Records document-processing credits from page processing notifications.
 * Notifications can be delivered more than once; the ledger key makes recording idempotent.
 */
export function registerUsageMetering(bus: EventBus, store: ProcessingStore, ledger: UsageLedger): void {
  bus.subscribe("notification.delivered", ({ notification, delivery }) => {
    if (notification.type !== "page.processing.completed") return;

    const attempt = store.attempts.get(notification.attemptId);
    if (!attempt) return;

    ledger.record({
      usageKey: `attempt:${attempt.id}`,
      quantity: 1,
      customerId: attempt.customerId,
      documentId: attempt.documentId,
      pageId: attempt.pageId,
      attemptId: attempt.id,
      notificationId: notification.notificationId,
      deliveryId: delivery.deliveryId,
      description: `Page ${attempt.pageId} processing attempt ${attempt.attemptNumber} (${notification.outcome})`,
    });
  });
}
