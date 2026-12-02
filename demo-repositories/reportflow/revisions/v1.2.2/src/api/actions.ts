import { z } from "zod";

/** Caller-chosen reference for an entity, e.g. "acme" or "q3-revenue". */
const Ref = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,31}$/, "references are lowercase, start with a letter, max 32 chars");

const Parameters = z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,31}$/), z.string().max(64));

export const CreateCustomer = z.object({
  type: z.literal("create_customer"),
  customer: Ref.describe("Reference for the new customer"),
  name: z.string().min(1).max(80).describe("Display name"),
});

export const SubmitReportRequest = z.object({
  type: z.literal("submit_report_request"),
  request: Ref.describe("Reference for the new report request"),
  customer: Ref.describe("Reference of an existing customer"),
  template: z.enum(["revenue-summary", "inventory-aging", "churn-cohort", "support-backlog"]),
  parameters: Parameters.describe("Template parameters, see README"),
  execution: Ref.describe("Reference for the request's first execution, which is queued immediately"),
});

export const StartExecution = z.object({
  type: z.literal("start_execution"),
  execution: Ref.describe("Reference of a queued execution; a worker picks it up"),
});

export const CompleteExecution = z.object({
  type: z.literal("complete_execution"),
  execution: Ref.describe("Reference of a running execution"),
  outcome: z.enum(["succeeded", "failed"]).describe("What the worker reports"),
  failureReason: z.string().min(1).max(200).optional().describe("Required when outcome is failed"),
});

export const ReplayExecution = z.object({
  type: z.literal("replay_execution"),
  source: Ref.describe("Reference of a finished execution to replay"),
  execution: Ref.describe("Reference for the new execution (same request)"),
  reason: z.string().max(200).optional(),
});

export const RedeliverNotification = z.object({
  type: z.literal("redeliver_notification"),
  execution: Ref.describe("Reference of a finished execution whose completion notification is delivered again"),
});

export const ReportFlowAction = z.discriminatedUnion("type", [
  CreateCustomer,
  SubmitReportRequest,
  StartExecution,
  CompleteExecution,
  ReplayExecution,
  RedeliverNotification,
]);

export type ReportFlowAction = z.infer<typeof ReportFlowAction>;

export interface ActionDescriptor {
  type: ReportFlowAction["type"];
  summary: string;
  parameters: Record<string, string>;
  resultFacts: string[];
}

export const actionCatalog: readonly ActionDescriptor[] = [
  {
    type: "create_customer",
    summary: "Create a customer account.",
    parameters: { customer: "new reference", name: "display name" },
    resultFacts: ["customerId"],
  },
  {
    type: "submit_report_request",
    summary: "Submit a report request; its first execution is queued.",
    parameters: {
      request: "new reference",
      customer: "existing customer reference",
      template: "revenue-summary | inventory-aging | churn-cohort | support-backlog",
      parameters: "template parameters",
      execution: "new reference for the first execution",
    },
    resultFacts: ["requestId", "executionId", "requestStatus", "executionStatus"],
  },
  {
    type: "start_execution",
    summary: "A worker starts a queued execution.",
    parameters: { execution: "queued execution reference" },
    resultFacts: ["executionId", "executionStatus"],
  },
  {
    type: "complete_execution",
    summary: "A worker finishes a running execution; a completion notification is delivered.",
    parameters: { execution: "running execution reference", outcome: "succeeded | failed", failureReason: "required if failed" },
    resultFacts: ["executionId", "executionStatus", "requestStatus", "notificationId", "artifactId?"],
  },
  {
    type: "replay_execution",
    summary: "Queue a new execution of the same request, based on a finished execution.",
    parameters: { source: "finished execution reference", execution: "new reference", reason: "optional" },
    resultFacts: ["executionId", "requestId", "attempt", "requestStatus"],
  },
  {
    type: "redeliver_notification",
    summary: "Deliver an execution's completion notification again (same notification id).",
    parameters: { execution: "finished execution reference" },
    resultFacts: ["notificationId", "deliveryId", "deliveryAttempt"],
  },
];
