import { INCLUDED_CREDITS_PER_PERIOD } from "../config";
import type { ProcessingStore } from "../store/in-memory-store";

export interface AllowanceSummary {
  customerId: string;
  periodId: string;
  periodEndsAt: string;
  includedCredits: number;
  creditsConsumed: number;
  includedCreditsRemaining: number;
  creditsBeyondIncluded: number;
}

/**
 * Customer-facing view of the current period's credit consumption (dashboard and usage emails).
 * Read-only: pricing is applied by the billing provider from the exported usage records.
 */
export class AllowanceView {
  constructor(private readonly store: ProcessingStore) {}

  forCustomer(customerId: string): AllowanceSummary {
    const period = this.store.openPeriod(customerId);
    const consumed = this.store.usageRecords.filter((r) => r.customerId === customerId && r.periodId === period.id).reduce((a, r) => a + r.quantity, 0);
    return {
      customerId,
      periodId: period.id,
      periodEndsAt: period.endsAt,
      includedCredits: INCLUDED_CREDITS_PER_PERIOD,
      creditsConsumed: consumed,
      includedCreditsRemaining: Math.max(0, INCLUDED_CREDITS_PER_PERIOD - consumed),
      creditsBeyondIncluded: Math.max(0, consumed - INCLUDED_CREDITS_PER_PERIOD),
    };
  }
}
