import { invalidTransition } from "./errors";

/** Account changes the AI can perform, each of which needs a human approval first. */
export type ProposedActionKind = "refund" | "replacement_order" | "password_reset" | "plan_change";

export type ProposedActionStatus = "pending_approval" | "approved" | "declined" | "executed" | "withdrawn";

export interface ProposedAction {
  id: string;
  conversationId: string;
  issueId: string;
  kind: ProposedActionKind;
  status: ProposedActionStatus;
  proposedAt: string;
}

const ACTION_TRANSITIONS: Record<ProposedActionStatus, ProposedActionStatus[]> = {
  pending_approval: ["approved", "declined", "withdrawn"],
  approved: ["executed", "withdrawn"],
  declined: [],
  executed: [],
  withdrawn: [],
};

export function assertProposedActionTransition(action: ProposedAction, to: ProposedActionStatus): void {
  if (!ACTION_TRANSITIONS[action.status].includes(to)) throw invalidTransition("Proposed action", action.id, action.status, to);
}
