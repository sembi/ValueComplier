import { invalidTransition } from "./errors";

export type BillingPeriodStatus = "open" | "closed";

/** A monthly period. Usage is attributed to the customer's open period. */
export interface BillingPeriod {
  id: string;
  customerId: string;
  sequence: number;
  startsAt: string;
  endsAt: string;
  status: BillingPeriodStatus;
}

export function assertPeriodTransition(period: BillingPeriod, to: BillingPeriodStatus): void {
  if (!(period.status === "open" && to === "closed")) throw invalidTransition("Billing period", period.id, period.status, to);
}
