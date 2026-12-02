import type { BillingPeriodService } from "../services/billing-period-service";
import type { ScheduledJob } from "./scheduler";

/** Closes ended billing periods and opens the next period for each customer. */
export function periodRolloverJob(periods: BillingPeriodService): ScheduledJob {
  return { name: "period-rollover", run: () => periods.rollOver() };
}
