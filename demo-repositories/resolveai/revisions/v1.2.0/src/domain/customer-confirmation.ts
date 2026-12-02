/** The end customer stating that their problem is solved. */
export interface CustomerConfirmation {
  id: string;
  conversationId: string;
  issueId: string;
  at: string;
}
