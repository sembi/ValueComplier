export type UsageMeter = "document_credits";

/** A credit consumption event written by the billing module and exported to the billing provider. */
export interface UsageRecord {
  id: string;
  /** Idempotency key. At most one record exists per key. */
  usageKey: string;
  meter: UsageMeter;
  quantity: number;
  customerId: string;
  periodId: string;
  documentId: string;
  pageId: string;
  attemptId: string;
  notificationId: string;
  deliveryId: string;
  description: string;
  recordedAt: string;
}

export type UsageRecordInput = Omit<UsageRecord, "id" | "recordedAt" | "meter" | "periodId">;

export interface UsageLedgerEntry {
  usageKey: string;
  outcome: "recorded" | "duplicate_ignored";
  usageRecordId: string;
  notificationId: string;
  deliveryId: string;
  at: string;
}
