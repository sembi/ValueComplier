import { invalidTransition } from "./errors";

export type ReportTemplateId = "revenue-summary" | "inventory-aging" | "churn-cohort" | "support-backlog";

export type ReportRequestStatus = "open" | "fulfilled" | "unfulfilled";

export interface ReportRequest {
  id: string;
  customerId: string;
  template: ReportTemplateId;
  parameters: Record<string, string>;
  status: ReportRequestStatus;
  submittedAt: string;
  /** Executions in the order they were queued. */
  executionIds: string[];
  latestArtifactId?: string;
}

const REQUEST_TRANSITIONS: Record<ReportRequestStatus, ReportRequestStatus[]> = {
  open: ["fulfilled", "unfulfilled"],
  unfulfilled: ["open", "fulfilled"],
  fulfilled: [],
};

export function assertRequestTransition(request: ReportRequest, to: ReportRequestStatus): void {
  if (request.status === to) return;
  if (!REQUEST_TRANSITIONS[request.status].includes(to)) {
    throw invalidTransition("Report request", request.id, request.status, to);
  }
}
