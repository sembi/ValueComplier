import { AI } from "../domain/actor";
import type { AIExecution } from "../domain/ai-execution";
import type { AIResponse, AIResponseOutcome } from "../domain/ai-response";
import type { Conversation } from "../domain/conversation";
import { conflict } from "../domain/errors";
import { assertProposedActionTransition, type ProposedAction, type ProposedActionKind } from "../domain/proposed-action";
import type { ActivityLog } from "../activity/activity-log";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { SupportStore } from "../store/in-memory-store";
import type { ConversationService } from "./conversation-service";

const UNABLE_MESSAGE = "I'm not able to help with this one. I've passed it to our support team.";

/** The AI assistant: replies, proposes account actions, and carries out approved actions. */
export class AIAgentService {
  constructor(
    private readonly store: SupportStore,
    private readonly conversations: ConversationService,
    private readonly activity: ActivityLog,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  respond(conversationId: string, outcome: AIResponseOutcome): AIResponse {
    const conversation = this.assertAIHandling(conversationId);
    if (conversation.status !== "awaiting_ai") throw conflict(`Conversation ${conversation.id} is ${conversation.status}; the AI has nothing to reply to`);
    const response: AIResponse = { id: this.ids.next("air"), conversationId, outcome, at: this.clock.now() };
    this.store.aiResponses.push(response);
    if (outcome === "answered") {
      this.conversations.addMessage(conversation, AI, "Here is how to sort this out: ...");
      this.conversations.transition(conversation, "awaiting_customer", AI);
    } else {
      this.conversations.addMessage(conversation, AI, UNABLE_MESSAGE);
      this.conversations.transition(conversation, "awaiting_agent", AI);
    }
    return response;
  }

  propose(conversationId: string, kind: ProposedActionKind): ProposedAction {
    const conversation = this.assertAIHandling(conversationId);
    if (conversation.status !== "awaiting_ai" && conversation.status !== "awaiting_customer") {
      throw conflict(`Conversation ${conversation.id} is ${conversation.status}; the AI cannot propose an action now`);
    }
    const open = this.store.actionsFor(conversationId).find((a) => a.status === "pending_approval" || a.status === "approved");
    if (open) throw conflict(`Action ${open.id} is still ${open.status}`);
    const action: ProposedAction = {
      id: this.ids.next("pra"),
      conversationId,
      issueId: conversation.issueId,
      kind,
      status: "pending_approval",
      proposedAt: this.clock.now(),
    };
    this.store.proposedActions.set(action.id, action);
    this.activity.record("proposed_action", action.id, null, action.status, AI);
    this.conversations.addMessage(conversation, AI, `I can do a ${kind.replace("_", " ")} for you once a teammate approves it.`);
    this.conversations.transition(conversation, "awaiting_approval", AI);
    return action;
  }

  execute(actionId: string): AIExecution {
    const action = this.store.getProposedAction(actionId);
    const conversation = this.assertAIHandling(action.conversationId);
    assertProposedActionTransition(action, "executed");
    const approval = this.store.approvals.filter((a) => a.proposedActionId === action.id && a.decision === "approved").at(-1);
    if (!approval) throw conflict(`Action ${action.id} has no approval`);
    this.activity.record("proposed_action", action.id, action.status, "executed", AI);
    action.status = "executed";
    const execution: AIExecution = {
      id: this.ids.next("aix"),
      proposedActionId: action.id,
      conversationId: conversation.id,
      approvalId: approval.id,
      result: "completed",
      at: this.clock.now(),
    };
    this.store.executions.push(execution);
    this.conversations.addMessage(conversation, AI, `Done: your ${action.kind.replace("_", " ")} has been processed.`);
    this.conversations.transition(conversation, "awaiting_customer", AI);
    return execution;
  }

  private assertAIHandling(conversationId: string): Conversation {
    const conversation = this.store.getConversation(conversationId);
    if (conversation.status === "closed") throw conflict(`Conversation ${conversation.id} is closed`);
    if (conversation.handler !== "ai") throw conflict(`Conversation ${conversation.id} is handled by an agent`);
    return conversation;
  }
}
