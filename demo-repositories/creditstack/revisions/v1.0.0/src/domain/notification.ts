import type { FailureReason } from "./processing-attempt";

/** Published once per finished processing attempt; delivered at least once. */
export interface PageProcessedNotification {
  notificationId: string;
  type: "page.processing.completed";
  customerId: string;
  documentId: string;
  pageId: string;
  attemptId: string;
  outcome: "succeeded" | "failed";
  failureReason?: FailureReason;
  occurredAt: string;
}

export interface NotificationDelivery {
  deliveryId: string;
  notificationId: string;
  /** 1 for the first delivery, 2+ for redeliveries of the same notification. */
  attempt: number;
  deliveredAt: string;
}
