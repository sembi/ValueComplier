import type { Conversation } from "../domain/conversation";
import type { CustomerConfirmation } from "../domain/customer-confirmation";
import type { Issue } from "../domain/issue";
import type { ConversationClosedNotification, NotificationDelivery } from "../domain/notification";

export interface SupportEvents {
  "resolution.confirmed": { issue: Issue; conversation: Conversation; confirmation: CustomerConfirmation };
  "notification.delivered": { notification: ConversationClosedNotification; delivery: NotificationDelivery };
}

type Handler<K extends keyof SupportEvents> = (payload: SupportEvents[K]) => void;

/** Synchronous in-process event bus. Handlers run in subscription order. */
export class EventBus {
  private readonly handlers: { [K in keyof SupportEvents]?: Handler<K>[] } = {};

  subscribe<K extends keyof SupportEvents>(event: K, handler: Handler<K>): void {
    (this.handlers[event] ??= [] as never).push(handler as never);
  }

  publish<K extends keyof SupportEvents>(event: K, payload: SupportEvents[K]): void {
    for (const h of (this.handlers[event] ?? []) as Handler<K>[]) h(payload);
  }
}
