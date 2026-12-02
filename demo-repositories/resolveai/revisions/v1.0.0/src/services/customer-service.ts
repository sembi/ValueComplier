import type { ActivityLog } from "../activity/activity-log";
import { system } from "../domain/actor";
import type { Customer } from "../domain/customer";
import { validationFailed } from "../domain/errors";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";
import type { SupportStore } from "../store/in-memory-store";

export class CustomerService {
  constructor(
    private readonly store: SupportStore,
    private readonly activity: ActivityLog,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  create(name: string): Customer {
    if (!name.trim()) throw validationFailed("Customer name is required");
    const customer: Customer = { id: this.ids.next("cus"), name: name.trim(), createdAt: this.clock.now() };
    this.store.customers.set(customer.id, customer);
    this.activity.record("customer", customer.id, null, "active", system("onboarding"));
    return customer;
  }
}
