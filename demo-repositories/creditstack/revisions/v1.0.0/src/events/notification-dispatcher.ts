import { notFound } from "../domain/errors";
import type { NotificationDelivery, PageProcessedNotification } from "../domain/notification";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { ProcessingStore } from "../store/in-memory-store";
import type { EventBus } from "./event-bus";

/**
 * Delivers page processing notifications to subscribers and customer webhooks (at-least-once).
 * Every delivery is recorded; a redelivery carries the original notification id.
 */
export class NotificationDispatcher {
  constructor(
    private readonly store: ProcessingStore,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  publish(notification: PageProcessedNotification): NotificationDelivery {
    this.store.notifications.set(notification.notificationId, notification);
    return this.deliver(notification);
  }

  /** Re-sends the latest processing notification for a page (e.g. after a webhook timeout). */
  redeliverLatestForPage(pageId: string): NotificationDelivery {
    const notification = this.store.latestNotificationForPage(pageId);
    if (!notification) throw notFound("Processing notification for page", pageId);
    return this.deliver(notification);
  }

  private deliver(notification: PageProcessedNotification): NotificationDelivery {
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
