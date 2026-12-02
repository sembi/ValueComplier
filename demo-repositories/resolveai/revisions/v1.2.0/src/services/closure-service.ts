import type { ActivityLog } from "../activity/activity-log";
import type { Actor } from "../domain/actor";
import { assertConversationTransition, type Conversation } from "../domain/conversation";
import type { ClosureReason, ConversationClosure } from "../domain/conversation-closure";
import { assertIssueTransition } from "../domain/issue";
import type { NotificationDispatcher } from "../events/notification-dispatcher";
import { REOPEN_WINDOW_HOURS } from "../config";
import { addHours, type Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { SupportStore } from "../store/in-memory-store";

export interface CloseRequest {
  reason: ClosureReason;
  closedBy: Actor;
  note?: string;
}

/** Single closure workflow for every way a conversation can end. */
export class ClosureService {
  constructor(
    private readonly store: SupportStore,
    private readonly notifications: NotificationDispatcher,
    private readonly activity: ActivityLog,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  close(conversation: Conversation, request: CloseRequest): ConversationClosure {
    const issue = this.store.getIssue(conversation.issueId);
    assertConversationTransition(conversation, "closed");
    assertIssueTransition(issue, "closed");
    const now = this.clock.now();

    for (const action of this.store.actionsFor(conversation.id)) {
      if (action.status === "pending_approval" || action.status === "approved") {
        this.activity.record("proposed_action", action.id, action.status, "withdrawn", request.closedBy);
        action.status = "withdrawn";
      }
    }

    const closure: ConversationClosure = {
      id: this.ids.next("clo"),
      conversationId: conversation.id,
      issueId: issue.id,
      customerId: conversation.customerId,
      reason: request.reason,
      closedBy: request.closedBy,
      closedAt: now,
      handler: conversation.handler,
      aiAnswerCount: this.store.aiResponsesFor(conversation.id).filter((r) => r.outcome === "answered").length,
      executedActionCount: this.store.actionsFor(conversation.id).filter((a) => a.status === "executed").length,
      ...(request.note ? { note: request.note } : {}),
    };
    this.store.closures.push(closure);

    this.activity.record("conversation", conversation.id, conversation.status, "closed", request.closedBy);
    conversation.status = "closed";
    conversation.closureIds.push(closure.id);
    conversation.lastActivityAt = now;

    this.activity.record("issue", issue.id, issue.status, "closed", request.closedBy);
    issue.status = "closed";
    issue.closedAt = now;
    issue.reopenDeadline = addHours(now, REOPEN_WINDOW_HOURS);

    this.notifications.publish({
      notificationId: this.ids.next("ntf"),
      type: "conversation.closed",
      conversationId: conversation.id,
      issueId: issue.id,
      customerId: conversation.customerId,
      closureId: closure.id,
      reason: closure.reason,
      closedBy: closure.closedBy,
      occurredAt: now,
    });
    return closure;
  }
}
