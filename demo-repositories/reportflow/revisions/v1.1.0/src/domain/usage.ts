export type UsageMeter = "generated_reports";

export interface UsageRecord {
  id: string;
  /** Idempotency key. At most one record exists per key. */
  usageKey: string;
  meter: UsageMeter;
  quantity: number;
  customerId: string;
  sourceType: "report_execution" | "report_request";
  sourceId: string;
  requestId: string;
  executionId: string;
  notificationId: string;
  deliveryId: string;
  description: string;
  recordedAt: string;
}

export type UsageRecordInput = Omit<UsageRecord, "id" | "recordedAt" | "meter">;

export interface UsageLedgerEntry {
  usageKey: string;
  outcome: "recorded" | "duplicate_ignored";
  usageRecordId: string;
  notificationId: string;
  deliveryId: string;
  at: string;
}
