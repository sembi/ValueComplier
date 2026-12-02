import { notFound } from "../domain/errors";
import type { ConversationClosedNotification, NotificationDelivery } from "../domain/notification";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { SupportStore } from "../store/in-memory-store";
import type { EventBus } from "./event-bus";

/**
 * Delivers notifications to subscribers and customer webhooks (at-least-once).
 * Every delivery is recorded; a redelivery carries the original notification id.
 */
export class NotificationDispatcher {
  constructor(
    private readonly store: SupportStore,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  publish(notification: ConversationClosedNotification): NotificationDelivery {
    this.store.notifications.set(notification.notificationId, notification);
    return this.deliver(notification);
  }

  /** Re-sends the latest closure notification of an issue (e.g. after a webhook timeout). */
  redeliverLatest(issueId: string): NotificationDelivery {
    const notification = this.store.latestClosureNotification(issueId);
    if (!notification) throw notFound("Closure notification for issue", issueId);
    return this.deliver(notification);
  }

  private deliver(notification: ConversationClosedNotification): NotificationDelivery {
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
}
