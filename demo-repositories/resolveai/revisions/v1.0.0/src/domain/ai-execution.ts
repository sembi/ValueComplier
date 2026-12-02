/** The AI carrying out an approved action. */
export interface AIExecution {
  id: string;
  proposedActionId: string;
  conversationId: string;
  approvalId: string;
  result: "completed";
  at: string;
}
