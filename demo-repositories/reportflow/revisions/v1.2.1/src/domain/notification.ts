export interface ExecutionCompletedNotification {
  notificationId: string;
  type: "report.execution.completed";
  executionId: string;
  requestId: string;
  customerId: string;
  outcome: "succeeded" | "failed";
  occurredAt: string;
}

export interface NotificationDelivery {
  deliveryId: string;
  notificationId: string;
  /** 1 for the first delivery, 2+ for redeliveries of the same notification. */
  attempt: number;
  deliveredAt: string;
}
