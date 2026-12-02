import { z } from "zod";

/** Caller-chosen reference for an entity, e.g. "acme" or "march-invoices". */
const Ref = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,31}$/, "references are lowercase, start with a letter, max 32 chars");

const SimulatedFailure = z.object({
  page: z.number().int().min(1).describe("1-based page number"),
  reason: z.enum(["ocr_timeout", "rate_limited", "unreadable_scan", "unsupported_format"]),
  failAttempts: z
    .number()
    .int()
    .min(1)
    .max(5)
    .optional()
    .describe("Transient reasons only: consecutive attempts that fail before the page succeeds (default 1). Other reasons always fail."),
});

export const ProcessingAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("create_customer"), customer: Ref, name: z.string().min(1).max(80) }),
  z.object({
    type: z.literal("upload_document"),
    document: Ref.describe("Reference for the new document"),
    customer: Ref.describe("Reference of an existing customer"),
    name: z.string().min(1).max(120),
    pages: z.number().int().min(1).max(500),
    contentSeed: z.string().max(64).optional().describe("Documents uploaded with the same seed have identical page content"),
    simulatedFailures: z.array(SimulatedFailure).max(500).optional().describe("Sandbox engine only: pages that fail when processed"),
  }),
  z.object({ type: z.literal("process_document"), document: Ref.describe("An uploaded document; every page is processed") }),
  z.object({ type: z.literal("retry_page"), document: Ref, page: z.number().int().min(1) }),
  z.object({ type: z.literal("retry_failed_pages"), document: Ref.describe("Retry every currently failed page of the document") }),
  z.object({ type: z.literal("redeliver_notification"), document: Ref, page: z.number().int().min(1).describe("Deliver the page's latest processing notification again") }),
  z.object({ type: z.literal("advance_clock"), hours: z.number().int().min(1).max(2000).describe("Simulation only: move time forward; hourly jobs run each hour") }),
]);

export type ProcessingAction = z.infer<typeof ProcessingAction>;

export interface ActionDescriptor {
  type: ProcessingAction["type"];
  summary: string;
  parameters: Record<string, string>;
  resultFacts: string[];
}

export const actionCatalog: readonly ActionDescriptor[] = [
  { type: "create_customer", summary: "Create a customer account; its first monthly billing period opens.", parameters: { customer: "new reference", name: "display name" }, resultFacts: ["customerId", "periodId"] },
  {
    type: "upload_document",
    summary: "Upload a document of N pages. Each page gets a stable page id.",
    parameters: { document: "new reference", customer: "customer reference", name: "file name", pages: "1-500", contentSeed: "optional", simulatedFailures: "sandbox: [{page, reason, failAttempts?}]" },
    resultFacts: ["documentId", "pageCount", "documentStatus"],
  },
  {
    type: "process_document",
    summary: "Process every page of an uploaded document (one attempt per page).",
    parameters: { document: "document reference" },
    resultFacts: ["documentStatus", "pagesProcessed", "pagesFailed", "attemptsStarted", "creditsConsumedThisPeriod"],
  },
  { type: "retry_page", summary: "Customer retries one failed page.", parameters: { document: "document reference", page: "page number" }, resultFacts: ["attemptId", "attemptStatus", "pageStatus", "creditsConsumedThisPeriod"] },
  {
    type: "retry_failed_pages",
    summary: "Customer retries every failed page of a document (no-op when none failed).",
    parameters: { document: "document reference" },
    resultFacts: ["attemptsStarted", "documentStatus", "creditsConsumedThisPeriod"],
  },
  { type: "redeliver_notification", summary: "Deliver a page's latest processing notification again (same notification id).", parameters: { document: "document reference", page: "page number" }, resultFacts: ["notificationId", "deliveryAttempt"] },
  { type: "advance_clock", summary: "Simulation: move time forward hour by hour, running scheduled jobs.", parameters: { hours: "1-2000" }, resultFacts: ["now", "per-job affected record counts"] },
];
