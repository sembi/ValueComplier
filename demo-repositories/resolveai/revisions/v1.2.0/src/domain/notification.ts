import type { Actor } from "./actor";
import type { ClosureReason } from "./conversation-closure";

export interface ConversationClosedNotification {
  notificationId: string;
  type: "conversation.closed";
  conversationId: string;
  issueId: string;
  customerId: string;
  closureId: string;
  reason: ClosureReason;
  closedBy: Actor;
  occurredAt: string;
}

export interface NotificationDelivery {
  deliveryId: string;
  notificationId: string;
  /** 1 for the first delivery, 2+ for redeliveries of the same notification. */
  attempt: number;
  deliveredAt: string;
}
