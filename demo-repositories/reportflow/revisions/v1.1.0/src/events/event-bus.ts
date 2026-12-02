import type { ExecutionCompletedNotification, NotificationDelivery } from "../domain/notification";

export interface ReportFlowEvents {
  "notification.delivered": { notification: ExecutionCompletedNotification; delivery: NotificationDelivery };
}

type Handler<K extends keyof ReportFlowEvents> = (payload: ReportFlowEvents[K]) => void;

/** Synchronous in-process event bus. Handlers run in subscription order. */
export class EventBus {
  private readonly handlers: { [K in keyof ReportFlowEvents]?: Handler<K>[] } = {};

  subscribe<K extends keyof ReportFlowEvents>(event: K, handler: Handler<K>): void {
    (this.handlers[event] ??= [] as never).push(handler as never);
  }

  publish<K extends keyof ReportFlowEvents>(event: K, payload: ReportFlowEvents[K]): void {
    for (const h of (this.handlers[event] ?? []) as Handler<K>[]) h(payload);
  }
}
