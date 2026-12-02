import type { ActivityLog } from "../activity/activity-log";
import { agent, CUSTOMER, type Actor } from "../domain/actor";
import { assertConversationTransition, type Conversation, type ConversationStatus } from "../domain/conversation";
import type { ConversationClosure } from "../domain/conversation-closure";
import type { CustomerConfirmation } from "../domain/customer-confirmation";
import { conflict, validationFailed } from "../domain/errors";
import type { HumanTakeover } from "../domain/human-takeover";
import { assertIssueTransition, type Issue } from "../domain/issue";
import type { EventBus } from "../events/event-bus";
import type { NotificationDispatcher } from "../events/notification-dispatcher";
import { REOPEN_WINDOW_HOURS } from "../config";
import { addHours, type Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { SupportStore } from "../store/in-memory-store";

export class ConversationService {
  constructor(
    private readonly store: SupportStore,
    private readonly notifications: NotificationDispatcher,
    private readonly bus: EventBus,
    private readonly activity: ActivityLog,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  start(issue: Issue, firstMessage: string): Conversation {
    const now = this.clock.now();
    const conversation: Conversation = {
      id: this.ids.next("cnv"),
      issueId: issue.id,
      customerId: issue.customerId,
      status: "awaiting_ai",
      handler: "ai",
      messages: [{ author: CUSTOMER, body: firstMessage, at: now }],
      lastActivityAt: now,
      closureIds: [],
    };
    this.store.conversations.set(conversation.id, conversation);
    this.activity.record("conversation", conversation.id, null, conversation.status, CUSTOMER);
    return conversation;
  }

  customerMessage(conversationId: string, body: string): Conversation {
    const conversation = this.store.getConversation(conversationId);
    if (conversation.status === "closed") throw conflict(`Conversation ${conversation.id} is closed; reopen the issue first`);
    if (!body.trim()) throw validationFailed("Message body is required");
    this.addMessage(conversation, CUSTOMER, body);
    if (conversation.status === "awaiting_customer") this.transition(conversation, "awaiting_ai", CUSTOMER);
    return conversation;
  }

  takeOver(conversationId: string, agentId: string): HumanTakeover {
    const conversation = this.store.getConversation(conversationId);
    if (conversation.handler === "human") throw conflict(`Conversation ${conversation.id} is already handled by an agent`);
    const by = agent(agentId);
    this.transition(conversation, "agent_assigned", by);
    this.withdrawOpenActions(conversation, by);
    conversation.handler = "human";
    conversation.assignedAgentId = agentId;
    const takeover: HumanTakeover = { id: this.ids.next("tko"), conversationId: conversation.id, agentId, at: this.clock.now() };
    this.store.takeovers.push(takeover);
    this.touch(conversation);
    return takeover;
  }

  /** The end customer says the problem is solved; the conversation closes. */
  confirmResolution(conversationId: string): { confirmation: CustomerConfirmation; closure: ConversationClosure } {
    const conversation = this.store.getConversation(conversationId);
    if (conversation.status !== "awaiting_customer" && conversation.status !== "agent_assigned") {
      throw conflict(`Conversation ${conversation.id} is ${conversation.status}; there is nothing for the customer to confirm`);
    }
    const issue = this.store.getIssue(conversation.issueId);
    const now = this.clock.now();
    const confirmation: CustomerConfirmation = { id: this.ids.next("cnf"), conversationId: conversation.id, issueId: issue.id, at: now };
    this.store.confirmations.push(confirmation);
    this.addMessage(conversation, CUSTOMER, "That solved it, thanks.");

    assertIssueTransition(issue, "closed");
    this.transition(conversation, "closed", CUSTOMER);
    const closure: ConversationClosure = {
      id: this.ids.next("clo"),
      conversationId: conversation.id,
      issueId: issue.id,
      customerId: conversation.customerId,
      reason: "customer_confirmed",
      closedBy: CUSTOMER,
      closedAt: now,
      handler: conversation.handler,
      aiAnswerCount: this.store.aiResponsesFor(conversation.id).filter((r) => r.outcome === "answered").length,
      executedActionCount: this.store.actionsFor(conversation.id).filter((a) => a.status === "executed").length,
    };
    this.store.closures.push(closure);
    conversation.closureIds.push(closure.id);
    this.activity.record("issue", issue.id, issue.status, "closed", CUSTOMER);
    issue.status = "closed";
    issue.closedAt = now;
    issue.reopenDeadline = addHours(now, REOPEN_WINDOW_HOURS);
    this.publishClosed(closure);

    this.bus.publish("resolution.confirmed", { issue, conversation, confirmation });
    return { confirmation, closure };
  }

  /** A support agent closes the conversation. */
  agentClose(conversationId: string, agentId: string, note?: string): ConversationClosure {
    const conversation = this.store.getConversation(conversationId);
    const issue = this.store.getIssue(conversation.issueId);
    const by = agent(agentId);
    const now = this.clock.now();
    assertIssueTransition(issue, "closed");
    this.transition(conversation, "closed", by);
    this.withdrawOpenActions(conversation, by);
    const closure: ConversationClosure = {
      id: this.ids.next("clo"),
      conversationId: conversation.id,
      issueId: issue.id,
      customerId: conversation.customerId,
      reason: "agent_closed",
      closedBy: by,
      closedAt: now,
      handler: conversation.handler,
      aiAnswerCount: this.store.aiResponsesFor(conversation.id).filter((r) => r.outcome === "answered").length,
      executedActionCount: this.store.actionsFor(conversation.id).filter((a) => a.status === "executed").length,
      ...(note ? { note } : {}),
    };
    this.store.closures.push(closure);
    conversation.closureIds.push(closure.id);
    conversation.lastActivityAt = now;
    this.activity.record("issue", issue.id, issue.status, "closed", by);
    issue.status = "closed";
    issue.closedAt = now;
    issue.reopenDeadline = addHours(now, REOPEN_WINDOW_HOURS);
    this.publishClosed(closure);
    return closure;
  }

  /** Reopen after the issue was reopened by the customer. */
  reopen(conversation: Conversation): void {
    this.transition(conversation, conversation.handler === "human" ? "agent_assigned" : "awaiting_ai", CUSTOMER);
    this.touch(conversation);
  }

  transition(conversation: Conversation, to: ConversationStatus, actor: Actor): void {
    assertConversationTransition(conversation, to);
    this.activity.record("conversation", conversation.id, conversation.status, to, actor);
    conversation.status = to;
  }

  addMessage(conversation: Conversation, author: Actor, body: string): void {
    conversation.messages.push({ author, body: body.trim(), at: this.clock.now() });
    this.touch(conversation);
  }

  touch(conversation: Conversation): void {
    conversation.lastActivityAt = this.clock.now();
  }

  private withdrawOpenActions(conversation: Conversation, by: Actor): void {
    for (const action of this.store.actionsFor(conversation.id)) {
      if (action.status === "pending_approval" || action.status === "approved") {
        this.activity.record("proposed_action", action.id, action.status, "withdrawn", by);
        action.status = "withdrawn";
      }
    }
  }

  private publishClosed(closure: ConversationClosure): void {
    this.notifications.publish({
      notificationId: this.ids.next("ntf"),
      type: "conversation.closed",
      conversationId: closure.conversationId,
      issueId: closure.issueId,
      customerId: closure.customerId,
      reason: closure.reason,
      closureId: closure.id,
      closedBy: closure.closedBy,
      occurredAt: closure.closedAt,
    });
  }
}
