import type { EventBus } from "../events/event-bus";
import type { ReportFlowStore } from "../store/in-memory-store";
import type { UsageLedger } from "./usage-ledger";

/**
 * Turns delivered completion notifications into usage records.
 * Notifications can be delivered more than once; the ledger key makes recording idempotent.
 */
export function registerUsageMetering(bus: EventBus, store: ReportFlowStore, ledger: UsageLedger): void {
  bus.subscribe("notification.delivered", ({ notification, delivery }) => {
    if (notification.outcome !== "succeeded") return;

    const execution = store.getExecution(notification.executionId);
    const request = store.getRequest(execution.requestId);

    // Usage is keyed by the report request: the first successful execution of a request
    // records it, and later executions of the same request resolve to the same key.
    ledger.record({
      usageKey: `request:${request.id}`,
      quantity: 1,
      customerId: request.customerId,
      sourceType: "report_request",
      sourceId: request.id,
      requestId: request.id,
      executionId: execution.id,
      notificationId: notification.notificationId,
      deliveryId: delivery.deliveryId,
      description: `Report request ${request.id} fulfilled by execution ${execution.id}`,
    });
  });
}
