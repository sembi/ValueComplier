import type { UsageLedgerEntry, UsageRecord, UsageRecordInput } from "../domain/usage";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { ProcessingStore } from "../store/in-memory-store";

/**
 * Append-only credit ledger. Records are idempotent on `usageKey`: writing an existing key is
 * acknowledged and logged, but does not create a second record. Each record is attributed to the
 * customer's open billing period and exported to the billing provider, which applies the plan's
 * included credits and overage price.
 */
export class UsageLedger {
  constructor(
    private readonly store: ProcessingStore,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  record(input: UsageRecordInput): UsageLedgerEntry {
    const at = this.clock.now();
    const existing = this.store.usageRecords.find((r) => r.usageKey === input.usageKey);
    if (existing) {
      const entry: UsageLedgerEntry = {
        usageKey: input.usageKey,
        outcome: "duplicate_ignored",
        usageRecordId: existing.id,
        notificationId: input.notificationId,
        deliveryId: input.deliveryId,
        at,
      };
      this.store.usageLedgerEntries.push(entry);
      return entry;
    }
    const record: UsageRecord = {
      ...input,
      id: this.ids.next("usg"),
      meter: "document_credits",
      periodId: this.store.openPeriod(input.customerId).id,
      recordedAt: at,
    };
    this.store.usageRecords.push(record);
    const entry: UsageLedgerEntry = {
      usageKey: record.usageKey,
      outcome: "recorded",
      usageRecordId: record.id,
      notificationId: input.notificationId,
      deliveryId: input.deliveryId,
      at,
    };
    this.store.usageLedgerEntries.push(entry);
    return entry;
  }

  records(): readonly UsageRecord[] {
    return this.store.usageRecords;
  }

  entries(): readonly UsageLedgerEntry[] {
    return this.store.usageLedgerEntries;
  }
}
