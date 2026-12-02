import { ActivityLog } from "./activity/activity-log";
import { OperationsApi } from "./api/dispatcher";
import { AllowanceView } from "./billing/allowance";
import { UsageLedger } from "./billing/usage-ledger";
import { registerUsageMetering } from "./billing/usage-metering";
import { EventBus } from "./events/event-bus";
import { NotificationDispatcher } from "./events/notification-dispatcher";
import { periodRolloverJob } from "./jobs/period-rollover";
import { Scheduler } from "./jobs/scheduler";
import { systemClock, type Clock } from "./platform/clock";
import { createSequentialIds, type IdGenerator } from "./platform/ids";
import { BillingPeriodService } from "./services/billing-period-service";
import { CustomerService } from "./services/customer-service";
import { DocumentService } from "./services/document-service";
import { registerAutomaticRetries } from "./services/automatic-retry-service";
import { ProcessingService } from "./services/processing-service";
import { ProcessingStore } from "./store/in-memory-store";
import { SandboxOcrEngine } from "./worker/ocr-engine";

export interface CreditStackOptions {
  clock?: Clock;
  ids?: IdGenerator;
}

export function createCreditStack(options: CreditStackOptions = {}) {
  const clock = options.clock ?? systemClock;
  const ids = options.ids ?? createSequentialIds();

  const store = new ProcessingStore();
  const bus = new EventBus();
  const activity = new ActivityLog(clock);
  const engine = new SandboxOcrEngine();
  const ledger = new UsageLedger(store, clock, ids);
  const allowance = new AllowanceView(store);
  const notifications = new NotificationDispatcher(store, bus, clock, ids);
  const periods = new BillingPeriodService(store, activity, clock, ids);
  const customers = new CustomerService(store, periods, activity, clock, ids);
  const documents = new DocumentService(store, engine, activity, clock, ids);
  const processing = new ProcessingService(store, engine, notifications, bus, activity, clock, ids);

  const scheduler = new Scheduler();
  scheduler.register(periodRolloverJob(periods));

  registerUsageMetering(bus, store, ledger);
  registerAutomaticRetries(bus, store, processing);

  const api = new OperationsApi({ store, clock, scheduler, customers, documents, processing, notifications, allowance });

  return { api, store, activity, ledger, allowance, scheduler };
}

export type CreditStack = ReturnType<typeof createCreditStack>;

export { ProcessingAction, actionCatalog, type ActionDescriptor } from "./api/actions";
export { DomainError } from "./domain/errors";
export { createSequentialIds, type IdGenerator } from "./platform/ids";
export type { Clock, ControllableClock } from "./platform/clock";
export type { ActivityEntry } from "./activity/activity-log";
export type { ProcessingAttempt } from "./domain/processing-attempt";
export type { Page } from "./domain/page";
export type { BillingPeriod } from "./domain/billing-period";
export type { UsageRecord, UsageLedgerEntry } from "./domain/usage";
export type { PageProcessedNotification, NotificationDelivery } from "./domain/notification";
