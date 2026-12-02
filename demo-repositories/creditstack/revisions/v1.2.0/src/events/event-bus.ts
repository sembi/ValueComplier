import type { NotificationDelivery, PageProcessedNotification } from "../domain/notification";
import type { Page } from "../domain/page";
import type { ProcessingAttempt } from "../domain/processing-attempt";

export interface ProcessingEvents {
  /** Internal: an attempt finished (published once per attempt, never redelivered). */
  "attempt.finished": { attempt: ProcessingAttempt; page: Page };
  /** A delivery of a completion notification (at least once per attempt). */
  "notification.delivered": { notification: PageProcessedNotification; delivery: NotificationDelivery };
}

type Handler<K extends keyof ProcessingEvents> = (payload: ProcessingEvents[K]) => void;

/** Synchronous in-process event bus. Handlers run in subscription order. */
export class EventBus {
  private readonly handlers: { [K in keyof ProcessingEvents]?: Handler<K>[] } = {};

  subscribe<K extends keyof ProcessingEvents>(event: K, handler: Handler<K>): void {
    (this.handlers[event] ??= [] as never).push(handler as never);
  }

  publish<K extends keyof ProcessingEvents>(event: K, payload: ProcessingEvents[K]): void {
    for (const h of (this.handlers[event] ?? []) as Handler<K>[]) h(payload);
  }
}
