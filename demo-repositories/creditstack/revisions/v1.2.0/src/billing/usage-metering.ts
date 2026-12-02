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
    if (notification.outcome !== "succeeded") return;

    const page = store.getPage(notification.pageId);

    // Credits are keyed by page: a page that needed several attempts is recorded once.
    ledger.record({
      usageKey: `page:${page.id}`,
      quantity: 1,
      customerId: page.customerId,
      documentId: page.documentId,
      pageId: page.id,
      attemptId: notification.attemptId,
      notificationId: notification.notificationId,
      deliveryId: delivery.deliveryId,
      description: `Page ${page.pageNumber} of document ${page.documentId} processed`,
    });
  });
}
