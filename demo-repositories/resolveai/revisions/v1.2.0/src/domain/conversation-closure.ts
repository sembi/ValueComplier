import type { Actor } from "./actor";
import type { ConversationHandler } from "./conversation";

export type ClosureReason = "customer_confirmed" | "agent_closed" | "inactivity";

/** A conversation being closed, with a snapshot of how it was handled (for reporting). */
export interface ConversationClosure {
  id: string;
  conversationId: string;
  issueId: string;
  customerId: string;
  reason: ClosureReason;
  closedBy: Actor;
  closedAt: string;
  handler: ConversationHandler;
  aiAnswerCount: number;
  executedActionCount: number;
  note?: string;
}
