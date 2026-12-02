/**
 * PRIVATE benchmark scenarios for behaviours the runtime investigation agent discovered on its own
 * (Phase 3, evidence/investigations/inv_mx605n9p_dd0669.json findings 3 and 8). They were not
 * planted in ResolveAI. Never exposed to the agent. Pure action lists (no expected values).
 */
import type { BenchmarkScenario } from "./scenarios";

const setup = [
  { type: "create_customer", customer: "northwind", name: "Northwind Outfitters" },
  { type: "open_issue", issue: "i1", customer: "northwind", subject: "I was charged twice for my order", channel: "chat" },
];

export const DISCOVERED_SCENARIOS: BenchmarkScenario[] = [
  {
    id: "d1_redelivery_after_ai_involvement",
    title: "Historical closure notification redelivered after the conversation's AI involvement changed",
    actions: [
      ...setup,
      // An agent closes the issue before the AI has answered (no AI involvement at closure time).
      { type: "close_conversation", issue: "i1", agent: "maria.k", note: "Duplicate of an email thread" },
      // The customer reopens within the window; the AI then answers on the reopened conversation.
      { type: "reopen_issue", issue: "i1", reason: "Still charged twice" },
      { type: "ai_respond", issue: "i1", outcome: "answered" },
      // The original (historical) closure notification is delivered again, e.g. a webhook retry.
      { type: "redeliver_notification", issue: "i1" },
    ],
  },
  {
    id: "d2_approved_execution_without_answer",
    title: "AI-executed, human-approved refund succeeds without a conversational AI answer",
    actions: [
      ...setup,
      { type: "propose_action", issue: "i1", action: "refund1", kind: "refund" },
      { type: "approve_action", action: "refund1", agent: "maria.k" },
      { type: "execute_action", action: "refund1" },
      { type: "confirm_resolution", issue: "i1" },
      { type: "advance_clock", hours: 25 },
    ],
  },
];
