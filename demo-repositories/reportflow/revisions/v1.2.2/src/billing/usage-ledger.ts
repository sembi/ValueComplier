import type { UsageLedgerEntry, UsageRecord, UsageRecordInput } from "../domain/usage";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { ReportFlowStore } from "../store/in-memory-store";

/**
 * Append-only usage ledger. Records are idempotent on `usageKey`: writing an existing key
 * is acknowledged and logged, but does not create a second record.
 * Records are exported to the billing provider using `usageKey` as the event identifier.
 */
export class UsageLedger {
  constructor(
    private readonly store: ReportFlowStore,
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
    const record: UsageRecord = { ...input, id: this.ids.next("usg"), meter: "generated_reports", recordedAt: at };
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
