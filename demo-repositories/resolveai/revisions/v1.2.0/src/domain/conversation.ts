import type { Actor } from "./actor";
import { invalidTransition } from "./errors";

export type ConversationStatus =
  | "awaiting_ai"
  | "awaiting_customer"
  | "awaiting_approval"
  | "awaiting_agent"
  | "agent_assigned"
  | "closed";

/** Who is currently responsible for replying on the business's side. */
export type ConversationHandler = "ai" | "human";

export interface ConversationMessage {
  author: Actor;
  body: string;
  at: string;
}

export interface Conversation {
  id: string;
  issueId: string;
  customerId: string;
  status: ConversationStatus;
  handler: ConversationHandler;
  assignedAgentId?: string;
  messages: ConversationMessage[];
  lastActivityAt: string;
  closureIds: string[];
}

const CONVERSATION_TRANSITIONS: Record<ConversationStatus, ConversationStatus[]> = {
  awaiting_ai: ["awaiting_customer", "awaiting_approval", "awaiting_agent", "agent_assigned", "closed"],
  awaiting_customer: ["awaiting_ai", "awaiting_approval", "agent_assigned", "closed"],
  awaiting_approval: ["awaiting_ai", "agent_assigned", "closed"],
  awaiting_agent: ["agent_assigned", "closed"],
  agent_assigned: ["closed"],
  closed: ["awaiting_ai", "agent_assigned"],
};

export function assertConversationTransition(conversation: Conversation, to: ConversationStatus): void {
  if (!CONVERSATION_TRANSITIONS[conversation.status].includes(to)) {
    throw invalidTransition("Conversation", conversation.id, conversation.status, to);
  }
}
