import { notFound } from "../domain/errors";
import type { ExecutionCompletedNotification, NotificationDelivery } from "../domain/notification";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { ReportFlowStore } from "../store/in-memory-store";
import type { EventBus } from "./event-bus";

/**
 * Delivers completion notifications to subscribers (at-least-once).
 * Every delivery is recorded; a redelivery carries the original notification id.
 */
export class NotificationDispatcher {
  constructor(
    private readonly store: ReportFlowStore,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  deliver(notification: ExecutionCompletedNotification): NotificationDelivery {
    const attempt = this.store.deliveries.filter((d) => d.notificationId === notification.notificationId).length + 1;
    const delivery: NotificationDelivery = {
      deliveryId: this.ids.next("dlv"),
      notificationId: notification.notificationId,
      attempt,
      deliveredAt: this.clock.now(),
    };
    this.store.deliveries.push(delivery);
    this.bus.publish("notification.delivered", { notification, delivery });
    return delivery;
  }

  /** Re-sends the completion notification of an execution (e.g. after a webhook timeout). */
  redeliverForExecution(executionId: string): NotificationDelivery {
    const notification = this.store.notificationForExecution(executionId);
    if (!notification) throw notFound("Completion notification for execution", executionId);
    return this.deliver(notification);
  }
}
