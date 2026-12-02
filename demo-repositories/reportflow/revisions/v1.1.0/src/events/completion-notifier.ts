import type { ExecutionCompletedNotification } from "../domain/notification";
import type { ReportExecution } from "../domain/report-execution";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { ReportFlowStore } from "../store/in-memory-store";
import type { NotificationDispatcher } from "./notification-dispatcher";

export class CompletionNotifier {
  constructor(
    private readonly store: ReportFlowStore,
    private readonly dispatcher: NotificationDispatcher,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  /** Creates the execution's completion notification and delivers it once. */
  executionFinished(execution: ReportExecution): ExecutionCompletedNotification {
    if (execution.status !== "succeeded" && execution.status !== "failed") {
      throw new Error(`execution ${execution.id} has not finished`);
    }
    const notification: ExecutionCompletedNotification = {
      notificationId: this.ids.next("ntf"),
      type: "report.execution.completed",
      executionId: execution.id,
      requestId: execution.requestId,
      customerId: execution.customerId,
      outcome: execution.status,
      occurredAt: this.clock.now(),
    };
    this.store.notifications.set(notification.notificationId, notification);
    this.dispatcher.deliver(notification);
    return notification;
  }
}
