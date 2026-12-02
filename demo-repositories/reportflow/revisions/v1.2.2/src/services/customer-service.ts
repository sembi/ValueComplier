import type { ActivityLog } from "../activity/activity-log";
import type { Customer } from "../domain/customer";
import { validationFailed } from "../domain/errors";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { ReportFlowStore } from "../store/in-memory-store";

export class CustomerService {
  constructor(
    private readonly store: ReportFlowStore,
    private readonly activity: ActivityLog,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  create(name: string): Customer {
    if (!name.trim()) throw validationFailed("Customer name is required");
    const customer: Customer = { id: this.ids.next("cus"), name: name.trim(), status: "active", createdAt: this.clock.now() };
    this.store.customers.set(customer.id, customer);
    this.activity.record("customer", customer.id, null, customer.status);
    return customer;
  }
}
