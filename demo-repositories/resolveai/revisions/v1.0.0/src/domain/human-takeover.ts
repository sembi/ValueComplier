/** A support agent taking over a conversation from the AI; the AI stops replying. */
export interface HumanTakeover {
  id: string;
  conversationId: string;
  agentId: string;
  at: string;
}
