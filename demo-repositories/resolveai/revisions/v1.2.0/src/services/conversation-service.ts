import type { ActivityLog } from "../activity/activity-log";
import { agent, CUSTOMER, type Actor } from "../domain/actor";
import { assertConversationTransition, type Conversation, type ConversationStatus } from "../domain/conversation";
import type { ConversationClosure } from "../domain/conversation-closure";
import type { CustomerConfirmation } from "../domain/customer-confirmation";
import { conflict, validationFailed } from "../domain/errors";
import type { HumanTakeover } from "../domain/human-takeover";
import type { Issue } from "../domain/issue";
import type { EventBus } from "../events/event-bus";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { SupportStore } from "../store/in-memory-store";
import type { ClosureService } from "./closure-service";

export class ConversationService {
  constructor(
    private readonly store: SupportStore,
    private readonly closures: ClosureService,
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
    for (const action of this.store.actionsFor(conversation.id)) {
      if (action.status === "pending_approval" || action.status === "approved") {
        this.activity.record("proposed_action", action.id, action.status, "withdrawn", by);
        action.status = "withdrawn";
      }
    }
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
    const confirmation: CustomerConfirmation = {
      id: this.ids.next("cnf"),
      conversationId: conversation.id,
      issueId: issue.id,
      at: this.clock.now(),
    };
    this.store.confirmations.push(confirmation);
    this.addMessage(conversation, CUSTOMER, "That solved it, thanks.");
    const closure = this.closures.close(conversation, { reason: "customer_confirmed", closedBy: CUSTOMER });
    this.bus.publish("resolution.confirmed", { issue, conversation, confirmation });
    return { confirmation, closure };
  }

  /** A support agent closes the conversation. */
  agentClose(conversationId: string, agentId: string, note?: string): ConversationClosure {
    const conversation = this.store.getConversation(conversationId);
    return this.closures.close(conversation, { reason: "agent_closed", closedBy: agent(agentId), note });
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
}
