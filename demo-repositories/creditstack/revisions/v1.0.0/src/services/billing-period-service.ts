import type { ActivityLog } from "../activity/activity-log";
import { assertPeriodTransition, type BillingPeriod } from "../domain/billing-period";
import { BILLING_PERIOD_DAYS } from "../config";
import { addHours, type Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { ProcessingStore } from "../store/in-memory-store";

export class BillingPeriodService {
  constructor(
    private readonly store: ProcessingStore,
    private readonly activity: ActivityLog,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  open(customerId: string, startsAt: string): BillingPeriod {
    const sequence = this.store.periods.filter((p) => p.customerId === customerId).length + 1;
    const period: BillingPeriod = {
      id: this.ids.next("bpr"),
      customerId,
      sequence,
      startsAt,
      endsAt: addHours(startsAt, BILLING_PERIOD_DAYS * 24),
      status: "open",
    };
    this.store.periods.push(period);
    this.activity.record("billing_period", period.id, null, "open", "system:billing");
    return period;
  }

  /** Closes every open period whose end has passed and opens the next one. Returns the number rolled over. */
  rollOver(): number {
    const now = Date.parse(this.clock.now());
    let rolled = 0;
    for (const period of [...this.store.periods]) {
      if (period.status !== "open" || Date.parse(period.endsAt) > now) continue;
      assertPeriodTransition(period, "closed");
      period.status = "closed";
      this.activity.record("billing_period", period.id, "open", "closed", "system:period-rollover");
      this.open(period.customerId, period.endsAt);
      rolled++;
    }
    return rolled;
  }
}
