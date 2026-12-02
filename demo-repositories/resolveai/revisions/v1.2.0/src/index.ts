import { ActivityLog } from "./activity/activity-log";
import { OperationsApi } from "./api/dispatcher";
import { UsageLedger } from "./billing/usage-ledger";
import { registerUsageMetering } from "./billing/usage-metering";
import { EventBus } from "./events/event-bus";
import { NotificationDispatcher } from "./events/notification-dispatcher";
import { archiveClosedIssuesJob } from "./jobs/archive-closed-issues";
import { Scheduler } from "./jobs/scheduler";
import { smartCloseJob } from "./jobs/smart-close";
import { systemClock, type Clock } from "./platform/clock";
import { createSequentialIds, type IdGenerator } from "./platform/ids";
import { AIAgentService } from "./services/ai-agent-service";
import { ApprovalService } from "./services/approval-service";
import { ClosureService } from "./services/closure-service";
import { ConversationService } from "./services/conversation-service";
import { CustomerService } from "./services/customer-service";
import { IssueService } from "./services/issue-service";
import { SupportStore } from "./store/in-memory-store";

export interface ResolveAIOptions {
  clock?: Clock;
  ids?: IdGenerator;
}

export function createResolveAI(options: ResolveAIOptions = {}) {
  const clock = options.clock ?? systemClock;
  const ids = options.ids ?? createSequentialIds();

  const store = new SupportStore();
  const bus = new EventBus();
  const activity = new ActivityLog(clock);
  const ledger = new UsageLedger(store, clock, ids);
  const notifications = new NotificationDispatcher(store, bus, clock, ids);
  const closures = new ClosureService(store, notifications, activity, clock, ids);
  const conversations = new ConversationService(store, closures, bus, activity, clock, ids);
  const issues = new IssueService(store, conversations, activity, clock, ids);
  const ai = new AIAgentService(store, conversations, activity, clock, ids);
  const approvals = new ApprovalService(store, conversations, activity, clock, ids);
  const customers = new CustomerService(store, activity, clock, ids);

  const scheduler = new Scheduler();
  scheduler.register(smartCloseJob(store, closures, clock));
  scheduler.register(archiveClosedIssuesJob(store, activity, clock));

  registerUsageMetering(bus, store, ledger);

  const api = new OperationsApi({ store, clock, scheduler, customers, issues, conversations, ai, approvals, notifications });

  return { api, store, activity, ledger, scheduler };
}

export type ResolveAI = ReturnType<typeof createResolveAI>;

export { SupportAction, actionCatalog, type ActionDescriptor } from "./api/actions";
export { DomainError } from "./domain/errors";
export { createSequentialIds, type IdGenerator } from "./platform/ids";
export type { Clock, ControllableClock } from "./platform/clock";
export type { Actor } from "./domain/actor";
export type { ActivityEntry } from "./activity/activity-log";
export type { AIResponse } from "./domain/ai-response";
export type { ProposedAction } from "./domain/proposed-action";
export type { HumanApproval } from "./domain/human-approval";
export type { AIExecution } from "./domain/ai-execution";
export type { HumanTakeover } from "./domain/human-takeover";
export type { CustomerConfirmation } from "./domain/customer-confirmation";
export type { ConversationClosure } from "./domain/conversation-closure";
export type { IssueReopening } from "./domain/issue-reopening";
export type { UsageRecord, UsageLedgerEntry } from "./domain/usage";
export type { ConversationClosedNotification, NotificationDelivery } from "./domain/notification";
