export type UsageMeter = "ai_resolutions";

export interface UsageTrigger {
  type: "customer_confirmation" | "notification";
  id: string;
  deliveryId?: string;
}

export interface UsageRecord {
  id: string;
  /** Idempotency key. At most one record exists per key. */
  usageKey: string;
  meter: UsageMeter;
  quantity: number;
  customerId: string;
  issueId: string;
  conversationId: string;
  sourceType: "issue" | "conversation_closure";
  sourceId: string;
  trigger: UsageTrigger;
  description: string;
  recordedAt: string;
}

export type UsageRecordInput = Omit<UsageRecord, "id" | "recordedAt" | "meter">;

export interface UsageLedgerEntry {
  usageKey: string;
  outcome: "recorded" | "duplicate_ignored";
  usageRecordId: string;
  trigger: UsageTrigger;
  at: string;
}
