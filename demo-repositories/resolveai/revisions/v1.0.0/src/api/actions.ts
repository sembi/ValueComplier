import { z } from "zod";

/** Caller-chosen reference for an entity, e.g. "northwind" or "late-delivery". */
const Ref = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,31}$/, "references are lowercase, start with a letter, max 32 chars");
const AgentId = z.string().regex(/^[a-z][a-z0-9._-]{1,31}$/, "agent ids are lowercase handles");

export const SupportAction = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("create_customer"),
    customer: Ref.describe("Reference for the new customer account"),
    name: z.string().min(1).max(80),
  }),
  z.object({
    type: z.literal("open_issue"),
    issue: Ref.describe("Reference for the new issue (and its conversation)"),
    customer: Ref.describe("Reference of an existing customer account"),
    subject: z.string().min(1).max(120).describe("The end customer's first message"),
    channel: z.enum(["chat", "email"]),
  }),
  z.object({
    type: z.literal("customer_message"),
    issue: Ref,
    message: z.string().min(1).max(500),
  }),
  z.object({
    type: z.literal("ai_respond"),
    issue: Ref,
    outcome: z.enum(["answered", "unable_to_answer"]).describe("Whether the AI could provide an answer"),
  }),
  z.object({
    type: z.literal("propose_action"),
    issue: Ref,
    action: Ref.describe("Reference for the proposed action"),
    kind: z.enum(["refund", "replacement_order", "password_reset", "plan_change"]),
  }),
  z.object({ type: z.literal("approve_action"), action: Ref, agent: AgentId }),
  z.object({ type: z.literal("decline_action"), action: Ref, agent: AgentId, reason: z.string().min(1).max(200) }),
  z.object({ type: z.literal("execute_action"), action: Ref.describe("An approved action; the AI performs it") }),
  z.object({ type: z.literal("take_over"), issue: Ref, agent: AgentId }),
  z.object({ type: z.literal("confirm_resolution"), issue: Ref.describe("The end customer confirms the problem is solved") }),
  z.object({ type: z.literal("close_conversation"), issue: Ref, agent: AgentId, note: z.string().max(200).optional() }),
  z.object({ type: z.literal("reopen_issue"), issue: Ref, reason: z.string().min(1).max(200) }),
  z.object({
    type: z.literal("advance_clock"),
    hours: z.number().int().min(1).max(720).describe("Simulation only: move time forward; hourly jobs run on each hour"),
  }),
  z.object({ type: z.literal("redeliver_notification"), issue: Ref.describe("Deliver the latest closure notification again") }),
]);

export type SupportAction = z.infer<typeof SupportAction>;

export interface ActionDescriptor {
  type: SupportAction["type"];
  summary: string;
  parameters: Record<string, string>;
  resultFacts: string[];
}

export const actionCatalog: readonly ActionDescriptor[] = [
  { type: "create_customer", summary: "Create a customer account.", parameters: { customer: "new reference", name: "display name" }, resultFacts: ["customerId"] },
  {
    type: "open_issue",
    summary: "An end customer opens an issue; a conversation starts and waits for the AI.",
    parameters: { issue: "new reference", customer: "customer reference", subject: "first message", channel: "chat | email" },
    resultFacts: ["issueId", "conversationId", "conversationStatus"],
  },
  { type: "customer_message", summary: "The end customer writes in the conversation.", parameters: { issue: "issue reference", message: "text" }, resultFacts: ["conversationStatus"] },
  {
    type: "ai_respond",
    summary: "The AI replies to a conversation waiting for it.",
    parameters: { issue: "issue reference", outcome: "answered | unable_to_answer" },
    resultFacts: ["aiResponseId", "conversationStatus"],
  },
  {
    type: "propose_action",
    summary: "The AI proposes an account action that needs an agent's approval.",
    parameters: { issue: "issue reference", action: "new reference", kind: "refund | replacement_order | password_reset | plan_change" },
    resultFacts: ["proposedActionId", "actionStatus", "conversationStatus"],
  },
  { type: "approve_action", summary: "An agent approves a proposed action.", parameters: { action: "action reference", agent: "agent id" }, resultFacts: ["approvalId", "actionStatus", "conversationStatus"] },
  { type: "decline_action", summary: "An agent declines a proposed action.", parameters: { action: "action reference", agent: "agent id", reason: "text" }, resultFacts: ["approvalId", "actionStatus", "conversationStatus"] },
  { type: "execute_action", summary: "The AI carries out an approved action.", parameters: { action: "action reference" }, resultFacts: ["executionId", "actionStatus", "conversationStatus"] },
  { type: "take_over", summary: "An agent takes the conversation over from the AI.", parameters: { issue: "issue reference", agent: "agent id" }, resultFacts: ["takeoverId", "conversationStatus"] },
  {
    type: "confirm_resolution",
    summary: "The end customer confirms the problem is solved; the conversation closes.",
    parameters: { issue: "issue reference" },
    resultFacts: ["confirmationId", "closureId", "closureReason", "issueStatus"],
  },
  {
    type: "close_conversation",
    summary: "An agent closes the conversation.",
    parameters: { issue: "issue reference", agent: "agent id", note: "optional" },
    resultFacts: ["closureId", "closureReason", "issueStatus"],
  },
  {
    type: "reopen_issue",
    summary: "The end customer reopens a closed issue (only before it is archived).",
    parameters: { issue: "issue reference", reason: "text" },
    resultFacts: ["reopeningId", "hoursSinceClosure", "issueStatus", "conversationStatus"],
  },
  {
    type: "advance_clock",
    summary: "Simulation: move time forward hour by hour, running scheduled jobs each hour.",
    parameters: { hours: "1-720" },
    resultFacts: ["now", "per-job affected record counts"],
  },
  {
    type: "redeliver_notification",
    summary: "Deliver an issue's latest closure notification again (same notification id).",
    parameters: { issue: "issue reference" },
    resultFacts: ["notificationId", "deliveryId", "deliveryAttempt"],
  },
];
