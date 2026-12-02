import { ActivityLog } from "./activity/activity-log";
import { OperationsApi } from "./api/dispatcher";
import { UsageLedger } from "./billing/usage-ledger";
import { registerUsageMetering } from "./billing/usage-metering";
import { CompletionNotifier } from "./events/completion-notifier";
import { EventBus } from "./events/event-bus";
import { NotificationDispatcher } from "./events/notification-dispatcher";
import { systemClock, type Clock } from "./platform/clock";
import { createSequentialIds, type IdGenerator } from "./platform/ids";
import { CustomerService } from "./services/customer-service";
import { ExecutionService } from "./services/execution-service";
import { ReportRenderer } from "./services/report-renderer";
import { ReportRequestService } from "./services/report-request-service";
import { ReportFlowStore } from "./store/in-memory-store";

export interface ReportFlowOptions {
  clock?: Clock;
  ids?: IdGenerator;
}

export function createReportFlow(options: ReportFlowOptions = {}) {
  const clock = options.clock ?? systemClock;
  const ids = options.ids ?? createSequentialIds();

  const store = new ReportFlowStore();
  const bus = new EventBus();
  const activity = new ActivityLog(clock);
  const ledger = new UsageLedger(store, clock, ids);
  const dispatcher = new NotificationDispatcher(store, bus, clock, ids);
  const notifier = new CompletionNotifier(store, dispatcher, clock, ids);
  const renderer = new ReportRenderer(clock, ids);
  const executions = new ExecutionService(store, renderer, notifier, activity, clock, ids);
  const requests = new ReportRequestService(store, executions, activity, clock, ids);
  const customers = new CustomerService(store, activity, clock, ids);

  registerUsageMetering(bus, store, ledger);

  const api = new OperationsApi({ store, customers, requests, executions, notifications: dispatcher });

  return { api, store, activity, ledger, customers, requests, executions, notifications: dispatcher };
}

export type ReportFlow = ReturnType<typeof createReportFlow>;

export { ReportFlowAction, actionCatalog, type ActionDescriptor } from "./api/actions";
export { DomainError } from "./domain/errors";
export { createSequentialIds, type IdGenerator } from "./platform/ids";
export type { Clock } from "./platform/clock";
export type { ActivityEntry } from "./activity/activity-log";
export type { UsageRecord, UsageLedgerEntry } from "./domain/usage";
export type { ExecutionCompletedNotification, NotificationDelivery } from "./domain/notification";
