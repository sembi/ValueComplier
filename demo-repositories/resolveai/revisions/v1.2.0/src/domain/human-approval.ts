/** A support agent's decision on an action proposed by the AI. The agent does not perform the action. */
export interface HumanApproval {
  id: string;
  proposedActionId: string;
  agentId: string;
  decision: "approved" | "declined";
  reason?: string;
  at: string;
}
