import type { ActivityLog } from "../activity/activity-log";
import type { Customer } from "../domain/customer";
import { validationFailed } from "../domain/errors";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { ProcessingStore } from "../store/in-memory-store";
import type { BillingPeriodService } from "./billing-period-service";

export class CustomerService {
  constructor(
    private readonly store: ProcessingStore,
    private readonly periods: BillingPeriodService,
    private readonly activity: ActivityLog,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  /** Creates the customer and opens their first billing period. */
  create(name: string): Customer {
    if (!name.trim()) throw validationFailed("Customer name is required");
    const customer: Customer = { id: this.ids.next("cus"), name: name.trim(), createdAt: this.clock.now() };
    this.store.customers.set(customer.id, customer);
    this.activity.record("customer", customer.id, null, "active", "customer");
    this.periods.open(customer.id, customer.createdAt);
    return customer;
  }
}
